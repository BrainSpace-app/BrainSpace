package io.github.brainspacelabs.brainspace;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // the app's own plug-in is not in node_modules, so Capacitor does not find it by itself
        registerPlugin(BrainSpaceNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
