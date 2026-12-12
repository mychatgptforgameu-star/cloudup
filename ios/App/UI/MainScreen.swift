import SwiftUI
import UIKit
import CloudUpCore

/// The one screen of the app (DESIGN.md 8): header, sender field, the two pick buttons,
/// banner and hint, summary with clear button, the row list, and the "view files" link.
/// Five taps on the title open the diagnostics sheet.
struct MainScreen: View {
    @ObservedObject var model: AppModel
    private let importer: ImportCoordinator?
    private let notifier: Notifying?
    private let filesURL: String

    @State private var showPhotos = false
    @State private var showFiles = false
    @State private var showDiag = false
    @Environment(\.openURL) private var openURL

    init(model: AppModel, importer: ImportCoordinator?, notifier: Notifying?, filesURL: String) {
        self.model = model
        self.importer = importer
        self.notifier = notifier
        self.filesURL = filesURL
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            controls
            rows
            footer
        }
        .sheet(isPresented: $showPhotos) {
            PhotoPicker { providers in
                showPhotos = false
                importer?.importPhotos(providers)
            }
        }
        .sheet(isPresented: $showFiles) {
            DocumentPicker { urls in
                showFiles = false
                importer?.importFiles(urls)
            }
        }
        .sheet(isPresented: $showDiag) {
            diagSheet
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(Texts.appName)
                .font(.title2)
                .bold()
                .foregroundColor(.white)
                .onTapGesture(count: 5) {
                    showDiag = true
                }
            Text(Texts.subtitle)
                .font(.caption)
                .foregroundColor(.white)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
        .padding(.vertical, 22)
        .background(Theme.header)
    }

    private var controls: some View {
        VStack(spacing: 8) {
            TextField(Texts.senderLabel, text: $model.sender)
                .textFieldStyle(.roundedBorder)
                .autocorrectionDisabled()
                .padding(.top, 16)
                .padding(.bottom, 4)
            Button {
                notifier?.requestPermission()
                showPhotos = true
            } label: {
                Text(Texts.pickMedia)
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            Button {
                notifier?.requestPermission()
                showFiles = true
            } label: {
                Text(Texts.pickFiles)
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            if !model.screen.banner.isEmpty {
                Text(model.screen.banner)
                    .font(.footnote)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if !model.screen.hint.isEmpty {
                Text(model.screen.hint)
                    .font(.footnote)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if !model.screen.summary.isEmpty {
                HStack {
                    Text(model.screen.summary)
                        .font(.subheadline)
                    Spacer()
                    Button(Texts.clearDone) {
                        model.send(.clearDoneTapped)
                    }
                    .disabled(!model.screen.canClearDone)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }

    private var rows: some View {
        List {
            ForEach(model.screen.rows, id: \.id) { row in
                rowView(row)
                    .swipeActions {
                        Button(role: .destructive) {
                            model.send(.removeTapped(id: row.id))
                        } label: {
                            Text(Texts.remove)
                        }
                    }
            }
        }
        .listStyle(.plain)
    }

    private func rowView(_ row: RowModel) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(row.name)
                .lineLimit(1)
                .truncationMode(.middle)
            Text(row.status)
                .font(.caption)
                .foregroundColor(.secondary)
            if !row.detail.isEmpty {
                Text(row.detail)
                    .font(.caption2)
                    .foregroundColor(.secondary)
            }
            if row.showProgress {
                ProgressView(value: Double(row.percent), total: 100)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .onTapGesture {
            if row.canRetry {
                model.send(.retryTapped(id: row.id))
            }
        }
    }

    private var footer: some View {
        Button(Texts.viewFiles) {
            if let url = URL(string: filesURL) {
                openURL(url)
            }
        }
        .padding(.vertical, 10)
    }

    private var diagSheet: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(Texts.diagTitle)
                .font(.headline)
            ScrollView {
                Text(model.diagText)
                    .font(.system(size: 12, design: .monospaced))
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            Button(Texts.copy) {
                UIPasteboard.general.string = model.diagText
            }
        }
        .padding(16)
    }
}
