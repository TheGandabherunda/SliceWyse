# ProGuard / R8 rules for SliceWyse release builds.
# Keep Capacitor bridge classes, annotations, and our custom SaveFilePlugin.
-keepattributes *Annotation*,EnclosingMethod,Signature,InnerClasses,JavascriptInterface
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keep class in.dpdns.gandabherunda.slicewyse.SaveFilePlugin { *; }
-keepclassmembers class in.dpdns.gandabherunda.slicewyse.SaveFilePlugin {
    @com.getcapacitor.PluginMethod public *;
    @com.getcapacitor.annotation.ActivityCallback *;
}
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
# Preserve Cordova plugin classes referenced by name from config.xml.
-keep public class * extends org.apache.cordova.CordovaPlugin { *; }
