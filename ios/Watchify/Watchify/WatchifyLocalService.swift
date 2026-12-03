#if DEBUG
import CryptoKit
import Foundation
import Security

struct WatchifyMacPairing: Sendable {
    let host: String
    let port: Int
    let fingerprint: String
    let token: String

    init?(_ code: String) {
        guard code.utf8.count <= 220 else { return nil }
        let fields = code.trimmingCharacters(in: .whitespacesAndNewlines)
            .components(separatedBy: "|")
        guard fields.count == 5, fields[0] == "W1",
              let port = Int(fields[2]), (1024...65535).contains(port),
              String(port) == fields[2] else { return nil }
        let address = fields[1].components(separatedBy: ".")
        let octets = address.compactMap(UInt8.init)
        guard octets.count == 4, address == octets.map({ String($0) }) else { return nil }
        var allowed = octets[0] == 10 || (octets[0] == 172 && (16...31).contains(octets[1]))
            || (octets[0] == 192 && octets[1] == 168)
        #if targetEnvironment(simulator)
        allowed = allowed || fields[1] == "127.0.0.1"
        #endif
        let hex = CharacterSet(charactersIn: "0123456789abcdef")
        guard allowed, [fields[3], fields[4]].allSatisfy({
            $0.utf8.count == 64 && $0.unicodeScalars.allSatisfy(hex.contains)
        }) else { return nil }
        self.host = fields[1]; self.port = port
        self.fingerprint = fields[3]; self.token = fields[4]
    }

    func url(path: String) -> URL { URL(string: "https://\(host):\(port)\(path)")! }
}

private final class MacTrust: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let pairing: WatchifyMacPairing?
    init(_ pairing: WatchifyMacPairing?) { self.pairing = pairing }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let pairing, challenge.protectionSpace.host == pairing.host,
              challenge.protectionSpace.port == pairing.port,
              let trust = challenge.protectionSpace.serverTrust,
              let certificates = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
              let leaf = certificates.first else {
            completionHandler(.cancelAuthenticationChallenge, nil); return
        }
        let digest = SHA256.hash(data: SecCertificateCopyData(leaf) as Data)
            .map { String(format: "%02x", $0) }.joined()
        guard digest == pairing.fingerprint,
              SecTrustSetAnchorCertificates(trust, [leaf] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
              SecTrustEvaluateWithError(trust, nil) else {
            completionHandler(.cancelAuthenticationChallenge, nil); return
        }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }
}

enum WatchifyLocalService {
    static let offlineMessage: String = {
        #if targetEnvironment(simulator)
        return "Start Watchify on your Mac, then retry. If you paired this app, check the code in Settings."
        #else
        return "Run npm run iphone on your Mac and connect it in Watchify Settings. Both devices need the same Wi-Fi."
        #endif
    }()

    private static func perform(_ request: URLRequest, pairing: WatchifyMacPairing?) async throws -> (Data, HTTPURLResponse) {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.connectionProxyDictionary = [:]
        let session = URLSession(configuration: config, delegate: MacTrust(pairing), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, http.url == request.url,
              http.mimeType == "application/json", data.count <= 2_200_000 else { throw URLError(.badServerResponse) }
        return (data, http)
    }

    static func verify(_ pairing: WatchifyMacPairing) async throws {
        var request = URLRequest(url: pairing.url(path: "/pair"), timeoutInterval: 12)
        request.setValue(pairing.token, forHTTPHeaderField: "X-Watchify-Pairing")
        let (data, http) = try await perform(request, pairing: pairing)
        guard http.statusCode == 200,
              let reply = try JSONSerialization.jsonObject(with: data) as? [String: Bool],
              reply["paired"] == true else { throw URLError(.userAuthenticationRequired) }
    }

    static func send(body: Data, credential: String, pairing: WatchifyMacPairing? = nil) async throws -> Data {
        let url: URL
        if let pairing { url = pairing.url(path: "/api/collector") } else {
            #if targetEnvironment(simulator)
            url = URL(string: "http://127.0.0.1:3000/api/collector")!
            #else
            throw URLError(.notConnectedToInternet)
            #endif
        }
        var request = URLRequest(url: url, timeoutInterval: 105)
        request.httpMethod = "POST"
        request.setValue("Bearer " + credential, forHTTPHeaderField: "Authorization")
        request.setValue(pairing?.token, forHTTPHeaderField: "X-Watchify-Pairing")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        return try await perform(request, pairing: pairing).0
    }
}
#endif
