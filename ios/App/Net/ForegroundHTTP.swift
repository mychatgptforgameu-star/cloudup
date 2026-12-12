import Foundation
import CloudUpCore

final class ForegroundHTTP: ForegroundTransport {
    private let session: URLSession

    static func defaultConfiguration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 120
        return configuration
    }

    init(configuration: URLSessionConfiguration = ForegroundHTTP.defaultConfiguration()) {
        session = URLSession(configuration: configuration)
    }

    func send(_ request: HTTPRequest, completion: @escaping (TransportResult) -> Void) {
        guard let url = URL(string: request.url) else {
            DispatchQueue.main.async { completion(.networkError) }
            return
        }
        var urlRequest = URLRequest(url: url)
        urlRequest.httpMethod = request.method
        for (name, value) in request.headers {
            urlRequest.setValue(value, forHTTPHeaderField: name)
        }
        session.uploadTask(with: urlRequest, from: request.body) { data, response, error in
            let result: TransportResult
            if error != nil {
                result = .networkError
            } else if let http = response as? HTTPURLResponse {
                var headers: [String: String] = [:]
                for (name, value) in http.allHeaderFields {
                    headers[String(describing: name).lowercased()] = String(describing: value)
                }
                result = .response(HTTPResponse(status: http.statusCode, headers: headers, body: data ?? Data()))
            } else {
                result = .networkError
            }
            DispatchQueue.main.async { completion(result) }
        }.resume()
    }
}
