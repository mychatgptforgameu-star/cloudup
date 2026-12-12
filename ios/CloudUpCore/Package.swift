// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "CloudUpCore",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [
        .library(name: "CloudUpCore", targets: ["CloudUpCore"])
    ],
    targets: [
        .target(name: "CloudUpCore"),
        .testTarget(name: "CloudUpCoreTests", dependencies: ["CloudUpCore"])
    ]
)
