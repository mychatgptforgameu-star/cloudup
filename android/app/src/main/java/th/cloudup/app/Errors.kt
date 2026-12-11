package th.cloudup.app

/** Thai user-facing text for the error codes the upload core throws. */
object Errors {

    fun message(code: String): String = when {
        code == "no_network" -> "ไม่มีอินเทอร์เน็ต รอส่งต่ออัตโนมัติ"
        code.startsWith("start:") -> "เซิร์ฟเวอร์ไม่รับไฟล์ ($code)"
        else -> "ส่งไม่สำเร็จ ($code)"
    }
}
