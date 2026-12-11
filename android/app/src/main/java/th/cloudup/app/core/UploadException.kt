package th.cloudup.app.core

/** Upload failure carrying a machine-readable [code]. */
class UploadException(val code: String) : Exception(code)
