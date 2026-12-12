import Foundation
import CloudUpCore

final class BackgroundUploader: NSObject, BackgroundUploading, URLSessionTaskDelegate {
    static let shared = BackgroundUploader()

    var onProgress: ((_ tag: String, _ bytesSent: Int64) -> Void)?
    var onFinished: ((_ tag: String, _ outcome: TaskOutcome) -> Void)?
    var backgroundCompletionHandler: (() -> Void)?
    var onEventsDelivered: (() -> Void)?

    private lazy var session: URLSession = {
        URLSession(configuration: BackgroundUploader.makeConfiguration(), delegate: self, delegateQueue: .main)
    }()

    static func makeConfiguration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.background(withIdentifier: AppConfig.backgroundSessionIdentifier)
        configuration.isDiscretionary = false
        configuration.sessionSendsLaunchEvents = true
        configuration.allowsCellularAccess = true
        configuration.httpMaximumConnectionsPerHost = 3
        configuration.timeoutIntervalForResource = TimeInterval(Limits.resourceTimeoutSeconds)
        return configuration
    }

    static func outcome(status: Int?, error: Error?) -> TaskOutcome {
        if let error = error {
            let nsError = error as NSError
            guard nsError.domain == NSURLErrorDomain else { return .other }
            switch nsError.code {
            case NSURLErrorCancelled:
                return .cancelled
            case NSURLErrorFileDoesNotExist, NSURLErrorNoPermissionsToReadFile:
                return .fileMissing
            default:
                return .network
            }
        }
        if let status = status {
            return .http(status: status)
        }
        return .other
    }

    func begin(tag: String, url: URL, file: URL, headers: [String: String]) {
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        for (name, value) in headers {
            request.setValue(value, forHTTPHeaderField: name)
        }
        let task = session.uploadTask(with: request, fromFile: file)
        task.taskDescription = tag
        task.resume()
    }

    func cancel(tag: String) {
        session.getAllTasks { tasks in
            for task in tasks where task.taskDescription == tag {
                task.cancel()
            }
        }
    }

    func liveTags(completion: @escaping ([String]) -> Void) {
        session.getAllTasks { tasks in
            let tags = tasks
                .filter { $0.state == .running || $0.state == .suspended }
                .compactMap { $0.taskDescription }
            DispatchQueue.main.async { completion(tags) }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        guard let tag = task.taskDescription else { return }
        onProgress?(tag, totalBytesSent)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let tag = task.taskDescription else { return }
        let status = (task.response as? HTTPURLResponse)?.statusCode
        onFinished?(tag, BackgroundUploader.outcome(status: status, error: error))
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        DispatchQueue.main.async {
            self.onEventsDelivered?()
        }
    }
}
