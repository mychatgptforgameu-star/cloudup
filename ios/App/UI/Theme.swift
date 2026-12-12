import SwiftUI

/// The app's two colours and the header gradient (DESIGN.md 8, the brief's logo colours).
enum Theme {
    static let gradientStart = Color(red: 30/255, green: 136/255, blue: 229/255)
    static let gradientEnd = Color(red: 38/255, green: 198/255, blue: 218/255)

    static var header: LinearGradient {
        LinearGradient(
            gradient: Gradient(colors: [gradientStart, gradientEnd]),
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }
}
