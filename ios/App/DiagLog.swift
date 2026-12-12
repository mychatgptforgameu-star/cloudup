import Foundation

/// On-device record of engine events and their effects, shown in the hidden
/// diagnostics sheet. Keeps only the newest lines and rewrites the file on flush.
final class DiagLog {
    private let file: URL
    private let capacity: Int
    private var lines: [String] = []

    init(file: URL, capacity: Int = 300) {
        self.file = file
        self.capacity = capacity
        if let existing = try? String(contentsOf: file, encoding: .utf8) {
            let kept = existing.split(separator: "\n", omittingEmptySubsequences: true).map(String.init)
            if kept.count > capacity {
                lines = Array(kept.suffix(capacity))
            } else {
                lines = kept
            }
        }
    }

    var text: String {
        lines.joined(separator: "\n")
    }

    func add(_ line: String) {
        lines.append(line)
        if lines.count > capacity {
            lines.removeFirst(lines.count - capacity)
        }
    }

    func flush() {
        guard let data = text.data(using: .utf8) else { return }
        try? data.write(to: file, options: .atomic)
    }
}
