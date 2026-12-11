package th.cloudup.app.core

import java.io.IOException
import java.io.InputStream
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class UploadCoreTest {

    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    // ---------- helpers ----------

    private fun dispatch(handler: (RecordedRequest) -> MockResponse) {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = handler(request)
        }
    }

    private fun startClient() = StartClient(
        server.url("/start").toString(),
        OkHttpClient.Builder().followRedirects(true).build(),
    )

    private fun driveClient() = OkHttpClient.Builder().followRedirects(false).build()

    private fun uploader(chunk: Long = DriveUploader.DEFAULT_CHUNK) =
        DriveUploader(driveClient(), chunk)

    private fun source(size: Long) = object : ByteSource {
        override val size = size
        override fun open(offset: Long) = object : InputStream() {
            private var pos = offset
            override fun read(): Int =
                if (pos >= size) -1 else ((pos++ * 31 + 7) and 0xFF).toByte().toInt()

            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (pos >= size) return -1
                val n = minOf(len.toLong(), size - pos).toInt()
                for (k in 0 until n) b[off + k] = ((pos++ * 31 + 7) and 0xFF).toByte()
                return n
            }
        }
    }

    private fun okStart(url: String) =
        MockResponse().setResponseCode(200).setBody("{\"ok\":true,\"uploadUrl\":\"$url\",\"folder\":\"x\"}")

    private fun assertCode(expected: String, block: () -> Unit) {
        try {
            block()
            fail("expected UploadException($expected)")
        } catch (e: UploadException) {
            assertEquals(expected, e.code)
        }
    }

    // ---------- start ----------

    @Test
    fun startOkReturnsUploadUrl() {
        dispatch { okStart("https://drive.example/session/1") }
        val url = startClient().start("a.jpg", "image/jpeg", 3, "")
        assertEquals("https://drive.example/session/1", url)
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertTrue(request.getHeader("Content-Type")!!.startsWith("text/plain"))
    }

    @Test
    fun startErrorIsPrefixed() {
        dispatch { MockResponse().setResponseCode(200).setBody("{\"ok\":false,\"error\":\"bad_size\"}") }
        assertCode("start:bad_size") { startClient().start("a.bin", "application/octet-stream", 9_000_000_000L, "") }
    }

    @Test
    fun startHttp500BecomesCode() {
        dispatch { MockResponse().setResponseCode(500) }
        assertCode("start:http_500") { startClient().start("a.bin", "application/octet-stream", 1, "") }
    }

    @Test
    fun startNonJsonIsBadResponse() {
        dispatch { MockResponse().setResponseCode(200).setBody("<html>nope</html>") }
        assertCode("start:bad_response") { startClient().start("a.bin", "application/octet-stream", 1, "") }
    }

    @Test
    fun startWithoutUploadUrlIsBadResponse() {
        dispatch { MockResponse().setResponseCode(200).setBody("{\"ok\":true}") }
        assertCode("start:bad_response") { startClient().start("a.bin", "application/octet-stream", 1, "") }
    }

    @Test
    fun startFollowsRedirect() {
        dispatch { request ->
            if (request.path == "/start") {
                MockResponse().setResponseCode(302).setHeader("Location", server.url("/final").toString())
            } else {
                okStart("https://drive.example/session/redirected")
            }
        }
        val url = startClient().start("a.jpg", "image/jpeg", 3, "")
        assertEquals("https://drive.example/session/redirected", url)
        assertEquals("/start", server.takeRequest().path)
        assertEquals("/final", server.takeRequest().path)
    }

    @Test
    fun startSendsThaiNameAsUtf8() {
        dispatch { okStart("https://drive.example/session/utf8") }
        startClient().start("รูป ภูเขา.jpg", "image/jpeg", 3, "สมชาย")
        val body = server.takeRequest().body.readUtf8()
        assertTrue(body.contains("รูป ภูเขา.jpg"))
        assertTrue(body.contains("\"size\":3"))
    }

    // ---------- upload ----------

    @Test
    fun uploadUsesSixteenMibChunks() {
        val total = 40L * 1024 * 1024
        val putCount = java.util.concurrent.atomic.AtomicInteger()
        dispatch {
            val n = putCount.incrementAndGet()
            if (n < 3) MockResponse().setResponseCode(308).setHeader("Range", "bytes=0-${n * 16L * 1024 * 1024 - 1}")
            else MockResponse().setResponseCode(200).setBody("{\"id\":\"file-1\"}")
        }
        var progressDone = 0L
        val id = uploader().upload(server.url("/u").toString(), source(total), "video/mp4", { sent, _ -> progressDone = sent })
        assertEquals("file-1", id)
        assertEquals(total, progressDone)
        assertEquals("bytes 0-16777215/$total", server.takeRequest().getHeader("Content-Range"))
        assertEquals("bytes 16777216-33554431/$total", server.takeRequest().getHeader("Content-Range"))
        assertEquals("bytes 33554432-41943039/$total", server.takeRequest().getHeader("Content-Range"))
        assertEquals(3, putCount.get())
    }

    @Test
    fun resumeFromRangeHeader() {
        val total = 40L * 1024 * 1024
        val n = java.util.concurrent.atomic.AtomicInteger()
        dispatch {
            if (n.incrementAndGet() == 1) {
                MockResponse().setResponseCode(308).setHeader("Range", "bytes=0-8388607")
            } else {
                MockResponse().setResponseCode(200).setBody("{\"id\":\"f\"}")
            }
        }
        uploader().upload(server.url("/u").toString(), source(total), "video/mp4", { _, _ -> })
        server.takeRequest()
        assertEquals("bytes 8388608-25165823/$total", server.takeRequest().getHeader("Content-Range"))
    }

    @Test
    fun rangeHeaderAbsentMeansZeroStored() {
        val n = java.util.concurrent.atomic.AtomicInteger()
        dispatch {
            if (n.incrementAndGet() == 1) MockResponse().setResponseCode(308)
            else MockResponse().setResponseCode(200).setBody("{\"id\":\"f\"}")
        }
        uploader().upload(server.url("/u").toString(), source(1024), "x/y", { _, _ -> }, sleeper = { })
        server.takeRequest()
        assertEquals("bytes 0-1023/1024", server.takeRequest().getHeader("Content-Range"))
    }

    @Test
    fun stalledSessionGivesUp() {
        val puts = java.util.concurrent.atomic.AtomicInteger()
        dispatch { puts.incrementAndGet(); MockResponse().setResponseCode(308) }
        val sleeps = mutableListOf<Long>()
        assertCode("http_stalled") {
            uploader().upload(server.url("/u").toString(), source(1024), "x/y", { _, _ -> }, sleeper = { sleeps.add(it) })
        }
        assertEquals(5, puts.get())
        assertEquals(listOf(1000L, 2000L, 4000L, 8000L), sleeps)
    }

    @Test
    fun progressMovesInsideAChunk() {
        dispatch { request ->
            request.body.readByteArray()
            MockResponse().setResponseCode(200).setBody("{\"id\":\"f\"}")
        }
        val seen = mutableListOf<Long>()
        uploader().upload(server.url("/u").toString(), source(3L * 1024 * 1024), "x/y", { sent, _ -> seen.add(sent) })
        assertEquals(listOf(1048576L, 2097152L, 3145728L, 3145728L), seen)
    }

    @Test
    fun retryOn503QueriesRangeThenResumes() {
        val total = 40L * 1024 * 1024
        val n = java.util.concurrent.atomic.AtomicInteger()
        dispatch {
            when (n.incrementAndGet()) {
                1 -> MockResponse().setResponseCode(503)
                2 -> MockResponse().setResponseCode(308).setHeader("Range", "bytes=0-8388607")
                else -> MockResponse().setResponseCode(200).setBody("{\"id\":\"f\"}")
            }
        }
        val sleeps = mutableListOf<Long>()
        uploader().upload(server.url("/u").toString(), source(total), "x/y", { _, _ -> }, sleeper = { sleeps.add(it) })
        assertEquals(listOf(1000L), sleeps)
        server.takeRequest()
        val query = server.takeRequest()
        assertEquals("bytes */$total", query.getHeader("Content-Range"))
        assertEquals("bytes 8388608-25165823/$total", server.takeRequest().getHeader("Content-Range"))
    }

    @Test
    fun retryOnDisconnect() {
        val n = java.util.concurrent.atomic.AtomicInteger()
        dispatch {
            if (n.incrementAndGet() == 1) {
                MockResponse().setResponseCode(200).setBody("{\"id\":\"first\"}")
                    .setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
                    .setHeader("Content-Length", "1000")
            } else {
                MockResponse().setResponseCode(200).setBody("{\"id\":\"after-retry\"}")
            }
        }
        val sleeps = mutableListOf<Long>()
        val id = uploader().upload(server.url("/u").toString(), source(1024), "x/y", { _, _ -> }, sleeper = { sleeps.add(it) })
        assertEquals("after-retry", id)
        assertTrue(sleeps.isNotEmpty())
        assertEquals(2, n.get())
    }

    @Test
    fun fiveFailuresThrow() {
        val puts = java.util.concurrent.atomic.AtomicInteger()
        dispatch { request ->
            if (request.getHeader("Content-Range")?.startsWith("bytes *") == true) {
                MockResponse().setResponseCode(500)
            } else {
                puts.incrementAndGet()
                MockResponse().setResponseCode(500)
            }
        }
        val sleeps = mutableListOf<Long>()
        assertCode("http_500") {
            uploader().upload(server.url("/u").toString(), source(1000), "x/y", { _, _ -> }, sleeper = { sleeps.add(it) })
        }
        assertEquals(listOf(1000L, 2000L, 4000L, 8000L), sleeps)
        assertEquals(5, puts.get())
    }

    @Test
    fun emptyFileSingleQueryPut() {
        val n = java.util.concurrent.atomic.AtomicInteger()
        dispatch {
            n.incrementAndGet()
            MockResponse().setResponseCode(200).setBody("{\"id\":\"empty\"}")
        }
        val id = uploader().upload(server.url("/u").toString(), source(0), "x/y", { _, _ -> })
        assertEquals("empty", id)
        assertEquals("bytes */0", server.takeRequest().getHeader("Content-Range"))
        assertEquals(1, n.get())
    }

    @Test
    fun expiredSessionThrows() {
        dispatch { MockResponse().setResponseCode(410) }
        assertCode("session_expired") {
            uploader().upload(server.url("/u").toString(), source(10), "x/y", { _, _ -> })
        }
    }

    @Test
    fun cancelStops() {
        val uploader = uploader()
        assertCode("cancelled") {
            uploader.upload(server.url("/u").toString(), source(1024), "x/y", { _, _ -> }, isCancelled = { true })
        }
    }

    @Test
    fun uploadJobRetriesTransientStart() {
        val starts = java.util.concurrent.atomic.AtomicInteger()
        dispatch { request ->
            if (request.path == "/start") {
                if (starts.incrementAndGet() == 1) MockResponse().setResponseCode(200).setBody("<html>oops</html>")
                else okStart(server.url("/u").toString())
            } else {
                MockResponse().setResponseCode(200).setBody("{\"id\":\"after-retry\"}")
            }
        }
        val sleeps = mutableListOf<Long>()
        val job = UploadJob(startClient(), uploader(), sleeper = { sleeps.add(it) })
        assertEquals("after-retry", job.run("a.bin", "x/y", "", source(10), { _, _ -> }))
        assertEquals(2, starts.get())
        assertEquals(listOf(2000L), sleeps)
    }

    @Test
    fun uploadJobDoesNotRetryServerRefusal() {
        val starts = java.util.concurrent.atomic.AtomicInteger()
        dispatch {
            starts.incrementAndGet()
            MockResponse().setResponseCode(200).setBody("{\"ok\":false,\"error\":\"bad_size\"}")
        }
        val job = UploadJob(startClient(), uploader(), sleeper = { })
        assertCode("start:bad_size") { job.run("a.bin", "x/y", "", source(10), { _, _ -> }) }
        assertEquals(1, starts.get())
    }

    @Test
    fun uploadJobRestartsOnceAfterExpiredSession() {
        val starts = java.util.concurrent.atomic.AtomicInteger()
        val puts = java.util.concurrent.atomic.AtomicInteger()
        dispatch { request ->
            if (request.path == "/start") {
                val n = starts.incrementAndGet()
                okStart(server.url("/u$n").toString())
            } else if (puts.incrementAndGet() == 1) {
                MockResponse().setResponseCode(410)
            } else {
                MockResponse().setResponseCode(200).setBody("{\"id\":\"second-session\"}")
            }
        }
        val job = UploadJob(startClient(), uploader())
        val id = job.run("a.jpg", "image/jpeg", "", source(10), { _, _ -> })
        assertEquals("second-session", id)
        assertEquals(2, starts.get())
    }

    @Test
    fun uploadJobRestartHappensOnlyOnce() {
        dispatch { request ->
            if (request.path == "/start") okStart(server.url("/u").toString())
            else MockResponse().setResponseCode(410)
        }
        val job = UploadJob(startClient(), uploader())
        assertCode("session_expired") { job.run("a.jpg", "image/jpeg", "", source(10), { _, _ -> }) }
    }

    @Test
    fun chunkSizeIsRoundedTo256KiB() {
        val n = java.util.concurrent.atomic.AtomicInteger()
        dispatch {
            if (n.incrementAndGet() == 1) MockResponse().setResponseCode(308).setHeader("Range", "bytes=0-262143")
            else MockResponse().setResponseCode(200).setBody("{\"id\":\"f\"}")
        }
        uploader(chunk = 300L * 1024).upload(
            server.url("/u").toString(), source(1024L * 1024), "x/y", { _, _ -> },
            sleeper = { Unit },
        )
        server.takeRequest()
        assertEquals("bytes 262144-524287/1048576", server.takeRequest().getHeader("Content-Range"))
    }

    @Test
    fun sourceIsStreamedFromOffset() {
        val source = source(300)
        val input = source.open(100)
        val first = input.read()
        input.close()
        assertEquals(((100 * 31 + 7) and 0xFF), first)
    }

    @Test
    fun truncatedSourceFails() {
        val short = object : ByteSource {
            override val size = 1000L
            override fun open(offset: Long) = "abc".byteInputStream()
        }
        dispatch { MockResponse().setResponseCode(308) }
        val sleeps = mutableListOf<Long>()
        assertCode("http_io") {
            uploader().upload(server.url("/u").toString(), short, "x/y", { _, _ -> }, sleeper = { sleeps.add(it) })
        }
        assertEquals(4, sleeps.size)
    }

    @Test
    fun progressNeverExceedsTotal() {
        val total = 600L
        val seen = mutableListOf<Long>()
        dispatch { MockResponse().setResponseCode(200).setBody("{\"id\":\"f\"}") }
        uploader(chunk = 256L * 1024).upload(server.url("/u").toString(), source(total), "x/y", { sent, t ->
            assertEquals(total, t)
            seen.add(sent)
        }, sleeper = { Unit }, isCancelled = { false })
        assertEquals(total, seen.last())
        assertTrue(seen.all { it <= total })
    }

    @Test
    fun queryDoneWhileRetryingFinishesUpload() {
        val n = java.util.concurrent.atomic.AtomicInteger()
        dispatch {
            when (n.incrementAndGet()) {
                1 -> MockResponse().setResponseCode(503)
                2 -> MockResponse().setResponseCode(200).setBody("{\"id\":\"already-there\"}")
                else -> MockResponse().setResponseCode(500)
            }
        }
        val id = uploader().upload(server.url("/u").toString(), source(1024), "x/y", { _, _ -> }, sleeper = { Unit })
        assertEquals("already-there", id)
    }

    @Test
    fun requestBodiesCarryChunkBytes() {
        var bodySize = -1L
        dispatch { request ->
            bodySize = request.bodySize
            MockResponse().setResponseCode(200).setBody("{\"id\":\"f\"}")
        }
        uploader().upload(server.url("/u").toString(), source(5000), "x/y", { _, _ -> })
        assertEquals(5000L, bodySize)
    }

    @Test
    fun clientTimeoutsAreSane() {
        val client = OkHttpClient.Builder().readTimeout(30, TimeUnit.SECONDS).build()
        val start = StartClient(server.url("/start").toString(), client)
        dispatch { okStart("https://drive.example/s") }
        assertEquals("https://drive.example/s", start.start("a", "b", 1, ""))
    }
}
