# OkHttp / Okio
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-keepattributes Signature
-keepattributes *Annotation*
-dontwarn javax.annotation.**

# WorkManager
-keep class androidx.work.** { *; }
