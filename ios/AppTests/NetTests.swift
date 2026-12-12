import XCTest
import Foundation
import CloudUpCore
@testable import CloudUp

private final class StubProtocol: URLProtocol {
    static var handler: ((URLRequest) -> (Int, [String: String], Data)?)?

    override class func canInit(with request: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        guard let handler = StubProtocol.handler, let (status, headers, body) = handler(request) else {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let response = HTTPURLResponse(url: request.url!,
                                       statusCode: status,
                                       httpVersion: "HTTP/1.1",
                                       headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

class NetTests: XCTestCase {
    override func tearDown() {
        StubProtocol.handler = nil
        super.tearDown()
    }

    private func foreground() -> ForegroundHTTP {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return ForegroundHTTP(configuration: configuration)
    }

    func testBackgroundConfiguration() {
        let configuration = BackgroundUploader.makeConfiguration()
        XCTAssertEqual(configuration.identifier, "th.cloudup.app.bg")
        XCTAssertFalse(configuration.isDiscretionary)
        XCTAssertTrue(configuration.sessionSendsLaunchEvents)
        XCTAssertTrue(configuration.allowsCellularAccess)
        XCTAssertEqual(configuration.httpMaximumConnectionsPerHost, 3)
        XCTAssertEqual(configuration.timeoutIntervalForResource, 604800)
    }

    func testForegroundDeliversResponse() {
        StubProtocol.handler = { _ in (308, ["Range": "bytes=0-99"], Data("x".utf8)) }
        let expectation = expectation(description: "response delivered")
        var result: TransportResult?
        var onMainThread = false
        foreground().send(HTTPRequest(method: "PUT",
                                      url: "https://u.example/s1",
                                      headers: ["Content-Range": "bytes */1000"],
                                      body: Data())) { value in
            result = value
            onMainThread = Thread.isMainThread
            expectation.fulfill()
        }
        wait(for: [expectation], timeout: 5)
        guard case let .response(response)? = result else {
            XCTFail("expected a response, got \(String(describing: result))")
            return
        }
        XCTAssertEqual(response.status, 308)
        XCTAssertEqual(response.headers["range"], "bytes=0-99")
        XCTAssertEqual(response.body, Data("x".utf8))
        XCTAssertTrue(onMainThread)
    }

    func testForegroundNetworkError() {
        StubProtocol.handler = { _ in nil }
        let expectation = expectation(description: "network error delivered")
        var result: TransportResult?
        foreground().send(HTTPRequest(method: "PUT",
                                      url: "https://u.example/s1",
                                      headers: [:],
                                      body: Data())) { value in
            result = value
            expectation.fulfill()
        }
        wait(for: [expectation], timeout: 5)
        XCTAssertEqual(result, .networkError)
    }

    func testOutcomeMapping() {
        XCTAssertEqual(BackgroundUploader.outcome(status: 200, error: nil), .http(status: 200))
        XCTAssertEqual(BackgroundUploader.outcome(status: 503, error: nil), .http(status: 503))
        XCTAssertEqual(BackgroundUploader.outcome(status: nil, error: URLError(.cancelled)), .cancelled)
        XCTAssertEqual(BackgroundUploader.outcome(status: nil, error: URLError(.notConnectedToInternet)), .network)
        XCTAssertEqual(BackgroundUploader.outcome(status: nil, error: URLError(.fileDoesNotExist)), .fileMissing)
        XCTAssertEqual(BackgroundUploader.outcome(status: nil, error: URLError(.noPermissionsToReadFile)), .fileMissing)
        XCTAssertEqual(BackgroundUploader.outcome(status: nil, error: NSError(domain: "x", code: 1)), .other)
        XCTAssertEqual(BackgroundUploader.outcome(status: nil, error: nil), .other)
    }
}
