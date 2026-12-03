#if DEBUG
import Foundation

/// The bundled page may request collector operations, never an arbitrary URL
/// or dealer identity. Only the simulator's loopback service receives this key.
private final class RejectServiceRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

enum WatchifyLocalService {
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 105
        return URLSession(configuration: config, delegate: RejectServiceRedirects(), delegateQueue: nil)
    }()

    static func send(body: Data, credential: String) async throws -> Data {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:3000/api/collector")!)
        request.httpMethod = "POST"
        request.setValue("Bearer " + credential, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, http.url == request.url,
              http.mimeType == "application/json", data.count <= 2_200_000 else { throw URLError(.badServerResponse) }
        return data
    }
}
#endif
