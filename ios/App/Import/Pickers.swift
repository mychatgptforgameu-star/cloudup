import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

/// System photo/video picker. Calls `onPicked` exactly once; the presenting screen closes the sheet.
struct PhotoPicker: UIViewControllerRepresentable {
    private let onPicked: ([NSItemProvider]) -> Void

    init(onPicked: @escaping ([NSItemProvider]) -> Void) {
        self.onPicked = onPicked
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(onPicked: onPicked)
    }

    func makeUIViewController(context: Context) -> PHPickerViewController {
        var configuration = PHPickerConfiguration()
        configuration.selectionLimit = 100
        configuration.filter = .any(of: [.images, .videos])
        configuration.preferredAssetRepresentationMode = .current
        let controller = PHPickerViewController(configuration: configuration)
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ uiViewController: PHPickerViewController, context: Context) {}

    final class Coordinator: NSObject, PHPickerViewControllerDelegate {
        private let onPicked: ([NSItemProvider]) -> Void
        private var fired = false

        init(onPicked: @escaping ([NSItemProvider]) -> Void) {
            self.onPicked = onPicked
        }

        func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
            guard !fired else { return }
            fired = true
            onPicked(results.map { $0.itemProvider })
        }
    }
}

/// Document picker that copies the picked files into the app. Calls `onPicked` exactly once
/// (empty array on cancel); the presenting screen closes the sheet.
struct DocumentPicker: UIViewControllerRepresentable {
    private let onPicked: ([URL]) -> Void

    init(onPicked: @escaping ([URL]) -> Void) {
        self.onPicked = onPicked
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(onPicked: onPicked)
    }

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let controller = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
        controller.allowsMultipleSelection = true
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ uiViewController: UIDocumentPickerViewController, context: Context) {}

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        private let onPicked: ([URL]) -> Void
        private var fired = false

        init(onPicked: @escaping ([URL]) -> Void) {
            self.onPicked = onPicked
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            guard !fired else { return }
            fired = true
            onPicked(urls)
        }

        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            guard !fired else { return }
            fired = true
            onPicked([])
        }
    }
}
