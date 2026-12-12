import Foundation
import CloudUpCore

protocol ForegroundTransport: AnyObject {
    func send(_ request: HTTPRequest, completion: @escaping (TransportResult) -> Void)
}

protocol BackgroundUploading: AnyObject {
    var onProgress: ((_ tag: String, _ bytesSent: Int64) -> Void)? { get set }
    var onFinished: ((_ tag: String, _ outcome: TaskOutcome) -> Void)? { get set }
    func begin(tag: String, url: URL, file: URL, headers: [String: String])
    func cancel(tag: String)
    func liveTags(completion: @escaping ([String]) -> Void)
}

protocol Notifying: AnyObject {
    func requestPermission()
    func notifyFinished(text: String)
}

protocol EventSink: AnyObject {
    func send(_ event: Event)
    func hasItem(id: String) -> Bool
    var uploadsDirectory: URL { get }
    var currentSender: String { get }
}

enum AppConfig {
    static let uploadEndpoint: String = "https://script.google.com/macros/s/AKfycbwdekH3sETlCUT9m-wsWl6mf-uh-0MIQtxnEoZvF-h2qFTTBFjGmhVCFde6vML2HsGX/exec"
    static let filesPageURL: String = "https://mychatgptforgameu-star.github.io/cloudup/#files"
    static let backgroundSessionIdentifier = "th.cloudup.app.bg"
    static let bundleIdentifier = "th.cloudup.app"
}
