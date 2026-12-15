import os

enum NativePerformance {
    private static let signposter = OSSignposter(subsystem: "tw.elisewait.app", category: "Performance")

    static func measure<Value>(_ name: StaticString, operation: () throws -> Value) rethrows -> Value {
        let interval = signposter.beginInterval(name, id: signposter.makeSignpostID())
        defer { signposter.endInterval(name, interval) }
        return try operation()
    }
}
