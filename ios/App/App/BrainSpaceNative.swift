import Capacitor
import Foundation
import Security
import UIKit
import UniformTypeIdentifiers

/// Capacitor's window, with the app's own plug-in, which Capacitor does not find by itself (it is not in node_modules).
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(BrainSpaceNativePlugin())
    }
}

private struct NativeError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// What the sync needs from iOS (src/mobile/native.ts): a folder chosen in the Files app, kept as a security-scoped
/// bookmark; HTTP with WebDAV's methods and binary bodies; secrets in the Keychain.
@objc(BrainSpaceNativePlugin)
public class BrainSpaceNativePlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "BrainSpaceNativePlugin"
    public let jsName = "BrainSpaceNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pickFolder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "folderExists", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "makeFolder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "http", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secretGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secretSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secretDelete", returnType: CAPPluginReturnPromise)
    ]

    private var picking: CAPPluginCall?
    private let work = DispatchQueue(label: "app.brainspace.native", attributes: .concurrent)

    // MARK: the folder

    @objc func pickFolder(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
            picker.delegate = self
            picker.allowsMultipleSelection = false
            self.picking = call
            self.bridge?.viewController?.present(picker, animated: true)
        }
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = picking else { return }
        picking = nil
        guard let url = urls.first else {
            call.resolve([:])
            return
        }
        let accessing = url.startAccessingSecurityScopedResource()
        defer { if accessing { url.stopAccessingSecurityScopedResource() } }
        do {
            // kept across restarts; the URL alone is usable only until the app ends
            let bookmark = try url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
            call.resolve(["root": bookmark.base64EncodedString(), "name": url.lastPathComponent])
        } catch {
            call.reject("The folder cannot be kept: \(error.localizedDescription)")
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        picking?.resolve([:])
        picking = nil
    }

    /// Runs `body` in the background with the folder at the call's `root` and `path`, opened from its bookmark.
    private func inFolder(_ call: CAPPluginCall, _ body: @escaping (URL) throws -> Void) {
        work.async {
            do {
                guard let root = call.getString("root"), let bookmark = Data(base64Encoded: root) else {
                    throw NativeError(message: "The sync folder is missing. Choose it again in Settings.")
                }
                var stale = false
                let folder = try URL(resolvingBookmarkData: bookmark, options: [], relativeTo: nil, bookmarkDataIsStale: &stale)
                let accessing = folder.startAccessingSecurityScopedResource()
                defer { if accessing { folder.stopAccessingSecurityScopedResource() } }
                let path = call.getString("path") ?? ""
                try body(path.isEmpty ? folder : folder.appendingPathComponent(path))
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    /// iCloud Drive keeps a file it moved off the device as a hidden `.<name>.icloud`.
    private func evicted(_ file: URL) -> URL {
        file.deletingLastPathComponent().appendingPathComponent(".\(file.lastPathComponent).icloud")
    }

    @objc func list(_ call: CAPPluginCall) {
        inFolder(call) { folder in
            let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
            let listed = names.compactMap { name -> String? in
                if name.hasPrefix(".") && name.hasSuffix(".icloud") { return String(name.dropFirst().dropLast(".icloud".count)) }
                return name.hasPrefix(".") ? nil : name
            }
            call.resolve(["names": Array(Set(listed))])
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        inFolder(call) { file in
            let manager = FileManager.default
            guard manager.fileExists(atPath: file.path) || manager.fileExists(atPath: self.evicted(file).path) else {
                call.resolve(["data": NSNull()])
                return
            }
            // a coordinated read has iCloud Drive bring a file back that it moved off the device
            var data: Data?
            var failure: Error?
            var coordination: NSError?
            NSFileCoordinator().coordinate(readingItemAt: file, options: [], error: &coordination) { url in
                do { data = try Data(contentsOf: url) } catch { failure = error }
            }
            if let error = coordination ?? failure { throw error }
            if let data = data { call.resolve(["data": data.base64EncodedString()]) } else { call.resolve(["data": NSNull()]) }
        }
    }

    /// Writes into a hidden temporary file first, so a reader never finds half a file under its name.
    @objc func write(_ call: CAPPluginCall) {
        inFolder(call) { file in
            let manager = FileManager.default
            let replace = call.getBool("replace") ?? false
            guard let data = Data(base64Encoded: call.getString("data") ?? "") else { throw NativeError(message: "No data to write") }
            try manager.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            if replace {
                try data.write(to: file, options: .atomic)
                call.resolve(["written": true])
                return
            }
            if manager.fileExists(atPath: file.path) {
                call.resolve(["written": false])
                return
            }
            let temporary = file.deletingLastPathComponent().appendingPathComponent(".tmp-\(UUID().uuidString)")
            try data.write(to: temporary)
            defer { try? manager.removeItem(at: temporary) }
            do {
                // a hard link fails when the name is taken, so two writers cannot both create it
                try manager.linkItem(at: temporary, to: file)
            } catch {
                if manager.fileExists(atPath: file.path) {
                    call.resolve(["written": false])
                    return
                }
                try manager.moveItem(at: temporary, to: file)
            }
            call.resolve(["written": true])
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        inFolder(call) { file in
            if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
            call.resolve()
        }
    }

    @objc func folderExists(_ call: CAPPluginCall) {
        inFolder(call) { folder in
            var isFolder: ObjCBool = false
            let exists = FileManager.default.fileExists(atPath: folder.path, isDirectory: &isFolder)
            call.resolve(["exists": exists && isFolder.boolValue])
        }
    }

    @objc func makeFolder(_ call: CAPPluginCall) {
        inFolder(call) { folder in
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            call.resolve()
        }
    }

    // MARK: HTTP

    @objc func http(_ call: CAPPluginCall) {
        guard let address = call.getString("url"), let url = URL(string: address) else {
            call.reject("No address")
            return
        }
        var request = URLRequest(url: url, timeoutInterval: 120)
        request.httpMethod = call.getString("method") ?? "GET"
        for (name, value) in call.getObject("headers") ?? [:] {
            request.setValue("\(value)", forHTTPHeaderField: name)
        }
        if let body = call.getString("body") { request.httpBody = Data(base64Encoded: body) }
        URLSession.shared.dataTask(with: request) { data, response, error in
            if let error = error {
                call.reject(error.localizedDescription)
                return
            }
            guard let response = response as? HTTPURLResponse else {
                call.reject("The server sent no HTTP answer")
                return
            }
            var headers: [String: String] = [:]
            for (name, value) in response.allHeaderFields { headers["\(name)"] = "\(value)" }
            call.resolve(["status": response.statusCode, "headers": headers, "body": (data ?? Data()).base64EncodedString()])
        }.resume()
    }

    // MARK: secrets

    private func secret(_ name: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "BrainSpace", kSecAttrAccount as String: name]
    }

    @objc func secretGet(_ call: CAPPluginCall) {
        var query = secret(call.getString("name") ?? "")
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound {
            call.resolve(["value": NSNull()])
        } else if status == errSecSuccess, let data = item as? Data, let value = String(data: data, encoding: .utf8) {
            call.resolve(["value": value])
        } else {
            call.reject("The Keychain answered \(status)")
        }
    }

    @objc func secretSet(_ call: CAPPluginCall) {
        let query = secret(call.getString("name") ?? "")
        SecItemDelete(query as CFDictionary)
        var item = query
        item[kSecValueData as String] = Data((call.getString("value") ?? "").utf8)
        // not in backups to other devices: there the sync asks for its passwords again
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        if status == errSecSuccess { call.resolve() } else { call.reject("The Keychain answered \(status)") }
    }

    @objc func secretDelete(_ call: CAPPluginCall) {
        let status = SecItemDelete(secret(call.getString("name") ?? "") as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound { call.resolve() } else { call.reject("The Keychain answered \(status)") }
    }
}
