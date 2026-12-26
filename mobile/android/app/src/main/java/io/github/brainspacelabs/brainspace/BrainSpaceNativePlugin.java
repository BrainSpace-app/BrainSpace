package io.github.brainspacelabs.brainspace;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONArray;

/**
 * What the sync needs from Android (mobile/src/native.ts): a folder chosen with the Storage Access Framework, HTTP
 * with WebDAV's methods and binary bodies, and secrets encrypted with a key in the Android Keystore.
 */
@CapacitorPlugin(name = "BrainSpaceNative")
public class BrainSpaceNativePlugin extends Plugin {

    private static final String KEY_ALIAS = "brainspace-secrets";
    private static final String SECRETS = "brainspace-secrets";
    private static final String EXTERNAL_STORAGE = "com.android.externalstorage.documents";
    private static final String SET_ASIDE = ".old-";
    private static final MediaType BYTES = MediaType.parse("application/octet-stream");

    /** Capacitor answers a plug-in's calls on one thread: files and HTTP run here so one does not hold up the rest. */
    private final ExecutorService work = Executors.newFixedThreadPool(4);
    private final OkHttpClient http = new OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .build();

    private final Object naming = new Object();

    private static class Versions {
        DocumentFile current;
        DocumentFile aside;
    }

    private interface Task {
        void run() throws Exception;
    }

    private void inBackground(PluginCall call, Task task) {
        work.execute(() -> {
            try {
                task.run();
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : e.toString(), e);
            }
        });
    }

    // --- the folder ---

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION |
            Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, intent, "folderPicked");
    }

    @ActivityCallback
    private void folderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        JSObject answer = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            call.resolve(answer);
            return;
        }
        Uri uri = data.getData();
        // kept across restarts; without it the folder could only be used until the app ends
        getContext().getContentResolver().takePersistableUriPermission(
            uri,
            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        );
        DocumentFile folder = DocumentFile.fromTreeUri(getContext(), uri);
        answer.put("root", uri.toString());
        answer.put("name", folder != null && folder.getName() != null ? folder.getName() : "Folder");
        call.resolve(answer);
    }

    private static List<String> parts(String path) {
        List<String> parts = new ArrayList<>();
        for (String part : path.split("/")) if (!part.isEmpty()) parts.add(part);
        return parts;
    }

    private DocumentFile rootOf(String root) throws FileNotFoundException {
        DocumentFile folder = DocumentFile.fromTreeUri(getContext(), Uri.parse(root));
        if (folder == null || !folder.exists()) {
            throw new FileNotFoundException("The sync folder cannot be opened. Choose it again in Settings.");
        }
        return folder;
    }

    /** The file or folder `name` in `parent`, or null. */
    private DocumentFile child(DocumentFile parent, String name) {
        Uri uri = parent.getUri();
        // on the device's storage a child's id is its parent's and its name: no need to list the folder
        if (EXTERNAL_STORAGE.equals(uri.getAuthority())) {
            String id = DocumentsContract.getDocumentId(uri) + "/" + name;
            DocumentFile found = DocumentFile.fromTreeUri(getContext(), DocumentsContract.buildDocumentUriUsingTree(uri, id));
            return found != null && found.exists() ? found : null;
        }
        return parent.findFile(name);
    }

    private Versions versions(DocumentFile parent, String name) {
        Versions versions = new Versions();
        if (EXTERNAL_STORAGE.equals(parent.getUri().getAuthority())) {
            versions.current = child(parent, name);
            versions.aside = child(parent, SET_ASIDE + name);
            return versions;
        }
        for (DocumentFile entry : parent.listFiles()) {
            String entryName = entry.getName();
            if (name.equals(entryName)) versions.current = entry;
            else if ((SET_ASIDE + name).equals(entryName)) versions.aside = entry;
        }
        return versions;
    }

    private static boolean rename(DocumentFile file, String name) {
        String before = file.getName();
        if (before == null || !file.renameTo(name)) return false;
        if (name.equals(file.getName())) return true;
        file.renameTo(before);
        return false;
    }

    private DocumentFile findOrRestore(DocumentFile parent, String name) {
        synchronized (naming) {
            Versions versions = versions(parent, name);
            if (versions.current != null) return versions.current;
            if (versions.aside != null) rename(versions.aside, name);
            return versions.aside;
        }
    }

    private boolean replaceWith(DocumentFile parent, DocumentFile temporary, String name) {
        Versions versions = versions(parent, name);
        DocumentFile old = versions.aside;
        if (versions.current != null) {
            if (versions.aside != null && !versions.aside.delete()) return false;
            old = versions.current;
            if (!rename(old, SET_ASIDE + name)) return false;
        }
        if (!rename(temporary, name)) return false;
        if (old != null) old.delete();
        return true;
    }

    private boolean putInPlace(DocumentFile parent, DocumentFile temporary, String name, boolean replace) throws IOException {
        synchronized (naming) {
            boolean existed = findOrRestore(parent, name) != null;
            if (existed && !replace) {
                temporary.delete();
                return false;
            }
            if (existed ? replaceWith(parent, temporary, name) : rename(temporary, name)) return true;
            if (!existed || findOrRestore(parent, name) != null) temporary.delete();
            throw new IOException("The file " + name + " cannot be named in the sync folder.");
        }
    }

    /** The folder at `path`; null when it is not there and not `create`. */
    private DocumentFile folder(String root, List<String> path, boolean create) throws IOException {
        DocumentFile folder = rootOf(root);
        for (String name : path) {
            DocumentFile next = child(folder, name);
            if (next == null) {
                if (!create) return null;
                next = folder.createDirectory(name);
                if (next == null) throw new IOException("The folder " + name + " cannot be made in the sync folder.");
            } else if (!next.isDirectory()) {
                throw new IOException(name + " in the sync folder is not a folder.");
            }
            folder = next;
        }
        return folder;
    }

    private DocumentFile file(String root, String path) throws IOException {
        List<String> parts = parts(path);
        if (parts.isEmpty()) return null;
        DocumentFile parent = folder(root, parts.subList(0, parts.size() - 1), false);
        return parent == null ? null : findOrRestore(parent, parts.get(parts.size() - 1));
    }

    @PluginMethod
    public void list(PluginCall call) {
        inBackground(call, () -> {
            DocumentFile folder = folder(call.getString("root"), parts(call.getString("path", "")), false);
            Set<String> names = new LinkedHashSet<>();
            if (folder != null) {
                for (DocumentFile entry : folder.listFiles()) {
                    String name = entry.getName();
                    if (name == null) continue;
                    if (name.startsWith(SET_ASIDE)) names.add(name.substring(SET_ASIDE.length()));
                    else if (!name.startsWith(".")) names.add(name);
                }
            }
            JSObject answer = new JSObject();
            answer.put("names", new JSONArray(names));
            call.resolve(answer);
        });
    }

    @PluginMethod
    public void read(PluginCall call) {
        inBackground(call, () -> {
            DocumentFile found = file(call.getString("root"), call.getString("path", ""));
            JSObject answer = new JSObject();
            if (found == null || !found.isFile()) {
                answer.put("data", JSObject.NULL);
            } else {
                try (InputStream in = getContext().getContentResolver().openInputStream(found.getUri())) {
                    answer.put("data", Base64.encodeToString(readAll(in), Base64.NO_WRAP));
                }
            }
            call.resolve(answer);
        });
    }

    /**
     * Writes into a hidden temporary file and then gives it its name, so a reader never finds half a file under it.
     */
    @PluginMethod
    public void write(PluginCall call) {
        inBackground(call, () -> {
            String root = call.getString("root");
            List<String> parts = parts(call.getString("path", ""));
            if (parts.isEmpty()) throw new IOException("No file name");
            boolean replace = Boolean.TRUE.equals(call.getBoolean("replace", false));
            byte[] data = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
            DocumentFile parent = folder(root, parts.subList(0, parts.size() - 1), true);
            String name = parts.get(parts.size() - 1);
            JSObject answer = new JSObject();
            if (!replace && findOrRestore(parent, name) != null) {
                answer.put("written", false);
                call.resolve(answer);
                return;
            }
            DocumentFile temporary = parent.createFile("application/octet-stream", ".tmp-" + UUID.randomUUID());
            if (temporary == null) throw new IOException("A file cannot be made in the sync folder.");
            try (OutputStream out = getContext().getContentResolver().openOutputStream(temporary.getUri(), "w")) {
                if (out == null) throw new IOException("The sync folder cannot be written to.");
                out.write(data);
            } catch (Exception e) {
                temporary.delete();
                throw e;
            }
            answer.put("written", putInPlace(parent, temporary, name, replace));
            call.resolve(answer);
        });
    }

    private void removeVersions(DocumentFile parent, String name) throws IOException {
        synchronized (naming) {
            Versions versions = versions(parent, name);
            boolean removed = versions.aside == null || versions.aside.delete();
            if (removed && versions.current != null) removed = versions.current.delete();
            if (!removed) throw new IOException("The file cannot be removed from the sync folder.");
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        inBackground(call, () -> {
            List<String> parts = parts(call.getString("path", ""));
            DocumentFile parent = parts.isEmpty() ? null : folder(call.getString("root"), parts.subList(0, parts.size() - 1), false);
            if (parent != null) removeVersions(parent, parts.get(parts.size() - 1));
            call.resolve();
        });
    }

    @PluginMethod
    public void folderExists(PluginCall call) {
        inBackground(call, () -> {
            JSObject answer = new JSObject();
            answer.put("exists", folder(call.getString("root"), parts(call.getString("path", "")), false) != null);
            call.resolve(answer);
        });
    }

    @PluginMethod
    public void makeFolder(PluginCall call) {
        inBackground(call, () -> {
            folder(call.getString("root"), parts(call.getString("path", "")), true);
            call.resolve();
        });
    }

    private static byte[] readAll(InputStream in) throws IOException {
        if (in == null) throw new IOException("The file cannot be read.");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[64 * 1024];
        int read;
        while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        return out.toByteArray();
    }

    // --- HTTP ---

    @PluginMethod
    public void http(PluginCall call) {
        inBackground(call, () -> {
            String body = call.getString("body");
            Request.Builder request = new Request.Builder().url(call.getString("url"));
            JSObject headers = call.getObject("headers", new JSObject());
            for (Iterator<String> names = headers.keys(); names.hasNext(); ) {
                String name = names.next();
                request.header(name, headers.getString(name));
            }
            RequestBody content = body == null ? null : RequestBody.create(Base64.decode(body, Base64.DEFAULT), BYTES);
            request.method(call.getString("method", "GET"), content);
            try (Response response = http.newCall(request.build()).execute()) {
                JSObject answer = new JSObject();
                answer.put("status", response.code());
                JSObject answerHeaders = new JSObject();
                for (String name : response.headers().names()) answerHeaders.put(name, response.header(name));
                answer.put("headers", answerHeaders);
                ResponseBody responseBody = response.body();
                answer.put("body", responseBody == null ? "" : Base64.encodeToString(responseBody.bytes(), Base64.NO_WRAP));
                call.resolve(answer);
            }
        });
    }

    // --- secrets ---

    private SecretKey secretKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) return ((KeyStore.SecretKeyEntry) store.getEntry(KEY_ALIAS, null)).getSecretKey();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(
            new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build()
        );
        return generator.generateKey();
    }

    private SharedPreferences secrets() {
        return getContext().getSharedPreferences(SECRETS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void secretGet(PluginCall call) {
        inBackground(call, () -> {
            String sealed = secrets().getString(call.getString("name"), null);
            JSObject answer = new JSObject();
            answer.put("value", sealed == null ? JSObject.NULL : open(sealed));
            call.resolve(answer);
        });
    }

    /** The secret, or JSON's null when it cannot be opened, e.g. after a backup was restored on another device. */
    private Object open(String sealed) {
        try {
            String[] parts = sealed.split(":", 2);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.DEFAULT)));
            return new String(cipher.doFinal(Base64.decode(parts[1], Base64.DEFAULT)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return JSObject.NULL;
        }
    }

    @PluginMethod
    public void secretSet(PluginCall call) {
        inBackground(call, () -> {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secretKey());
            byte[] sealed = cipher.doFinal(call.getString("value", "").getBytes(StandardCharsets.UTF_8));
            String value = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(sealed, Base64.NO_WRAP);
            if (!secrets().edit().putString(call.getString("name"), value).commit()) throw new IOException("The secret cannot be saved.");
            call.resolve();
        });
    }

    @PluginMethod
    public void secretDelete(PluginCall call) {
        inBackground(call, () -> {
            secrets().edit().remove(call.getString("name")).commit();
            call.resolve();
        });
    }
}
