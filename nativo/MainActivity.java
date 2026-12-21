package uy.investigacionvideos.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(InvVideoPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
