import Foundation

/// Builds the Apps Script start-call request and classifies its answer.
public enum StartAPI {
    public static func request(endpoint: String, fileName: String, mimeType: String, size: Int64, sender: String) -> HTTPRequest {
        let object: [String: Any] = [
            "action": "start",
            "fileName": fileName,
            "mimeType": mimeType,
            "size": NSNumber(value: size),
            "sender": sender,
        ]
        var body = Data()
        if let encoded = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]) {
            body = encoded
        }
        return HTTPRequest(
            method: "POST",
            url: endpoint,
            headers: ["Content-Type": "text/plain;charset=utf-8"],
            body: body
        )
    }

    public static func parse(_ result: TransportResult) -> StartResult {
        switch result {
        case .networkError:
            return .network
        case .response(let response):
            guard (200...299).contains(response.status) else {
                return classify("http_\(response.status)")
            }
            guard let object = try? JSONSerialization.jsonObject(with: response.body),
                  let data = object as? [String: Any] else {
                return .transient(code: "bad_response")
            }
            if (data["ok"] as? Bool) == true {
                if let uploadUrl = data["uploadUrl"] as? String, uploadUrl.hasPrefix("https://") {
                    return .ok(uploadUrl: uploadUrl)
                }
            }
            if let error = data["error"] as? String, !error.isEmpty {
                return classify(error)
            }
            return .transient(code: "bad_response")
        }
    }

    private static func classify(_ code: String) -> StartResult {
        if code == "bad_response" || code == "server" || code == "http_429" || code.hasPrefix("http_5") {
            return .transient(code: code)
        }
        return .permanent(code: code)
    }
}

/// Headers and answers of the Drive resumable session (PUT and status query).
public enum DriveWire {
    public static func putHeaders(offset: Int64, total: Int64, mime: String) -> [String: String] {
        let range = total == 0 ? "bytes */0" : "bytes \(offset)-\(total - 1)/\(total)"
        return ["Content-Type": mime, "Content-Range": range]
    }

    public static func statusRequest(url: String, total: Int64) -> HTTPRequest {
        HTTPRequest(
            method: "PUT",
            url: url,
            headers: ["Content-Range": "bytes */\(total)"],
            body: Data()
        )
    }

    public static func parseStatus(_ result: TransportResult) -> StatusResult {
        switch result {
        case .networkError:
            return .network
        case .response(let response):
            if response.status == 308 {
                return .resume(next: parseRangeNext(response.headers["range"]))
            }
            if (200...299).contains(response.status) {
                return .complete
            }
            if response.status == 404 || response.status == 410 {
                return .gone
            }
            return .transient(code: "http_\(response.status)")
        }
    }

    public static func parseRangeNext(_ header: String?) -> Int64 {
        guard let header = header else { return 0 }
        if header.trimmingCharacters(in: .whitespaces).isEmpty { return 0 }
        let tail: String
        if let dash = header.lastIndex(of: "-") {
            tail = String(header[header.index(after: dash)...])
        } else {
            tail = header
        }
        guard let last = Int64(tail.trimmingCharacters(in: .whitespacesAndNewlines)) else { return 0 }
        return last == Int64.max ? last : last + 1
    }
}
