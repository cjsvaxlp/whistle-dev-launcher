// An unprivileged child of the desktop app. Authorization stays in memory and
// is reused by SystemConfiguration; no password or authorization token is saved.
import Foundation
import AppKit
import Security
import SystemConfiguration

let managedPAC = "http://127.0.0.1:8899/plugin.cafe-projects/cybercafe.pac"

struct ProxyChange {
    let path: String
    let proxies: [String: Any]
}

func planChanges(_ rows: [[String: Any]], _ services: [String: [String: Any]], restore: Bool) throws -> [ProxyChange] {
    var changes: [ProxyChange] = []
    for row in rows {
        guard let name = row["service"] as? String, let url = row["url"] as? String,
              let pac = row["pac"] as? Bool, let web = row["web"] as? Bool,
              let secure = row["secureweb"] as? Bool, let discovery = row["discovery"] as? Bool else {
            throw NSError(domain: "Cybercafe", code: 1, userInfo: [NSLocalizedDescriptionKey: "系统代理备份字段无效。"])
        }
        let exact = services.filter { $0.value["UserDefinedName"] as? String == name }
        let matches = exact.isEmpty ? services.filter {
            ($0.value["Interface"] as? [String: Any])?["UserDefinedName"] as? String == name
        } : exact
        guard matches.count == 1, let (id, service) = matches.first else { continue }
        var proxies = service["Proxies"] as? [String: Any] ?? [:]
        if restore {
            // Restore only while the complete configuration we applied is
            // still owned by us. A later change belongs to the user/VPN.
            guard proxies["ProxyAutoConfigURLString"] as? String == managedPAC,
                  proxies["ProxyAutoConfigEnable"] as? Int == 1,
                  (proxies["HTTPEnable"] as? Int ?? 0) == 0,
                  (proxies["HTTPSEnable"] as? Int ?? 0) == 0,
                  (proxies["ProxyAutoDiscoveryEnable"] as? Int ?? 0) == 0 else { continue }
        }
        if restore && url.isEmpty { proxies.removeValue(forKey: "ProxyAutoConfigURLString") }
        else { proxies["ProxyAutoConfigURLString"] = restore ? url : managedPAC }
        proxies["ProxyAutoConfigEnable"] = restore ? (pac ? 1 : 0) : 1
        proxies["HTTPEnable"] = restore && web ? 1 : 0
        proxies["HTTPSEnable"] = restore && secure ? 1 : 0
        proxies["ProxyAutoDiscoveryEnable"] = restore && discovery ? 1 : 0
        if NSDictionary(dictionary: proxies).isEqual(to: service["Proxies"] as? [String: Any] ?? [:]) { continue }
        changes.append(ProxyChange(path: "/NetworkServices/\(id)/Proxies", proxies: proxies))
    }
    return changes
}

final class ProxySession {
    private var authorization: AuthorizationRef?
    init() throws {
        let status = AuthorizationCreate(nil, nil, [], &authorization)
        guard status == errAuthorizationSuccess else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status), userInfo: [NSLocalizedDescriptionKey: "无法创建网络设置授权会话。"])
        }
    }
    deinit { if let authorization { AuthorizationFree(authorization, []) } }
    private func failure(_ message: String) -> NSError {
        NSError(domain: "Cybercafe", code: Int(SCError()), userInfo: [NSLocalizedDescriptionKey: "\(message)；请确认系统授权后重试（\(SCError())）。"])
    }
    func apply(_ rows: [[String: Any]], restore: Bool) throws -> Int {
        guard let prefs = SCPreferencesCreateWithAuthorization(nil, "Cybercafe proxy" as CFString, nil, authorization) else {
            throw failure("无法打开网络配置")
        }
        func changes() throws -> [ProxyChange] {
            guard let services = SCPreferencesGetValue(prefs, "NetworkServices" as CFString) as? [String: [String: Any]] else {
                throw failure("无法读取网络服务配置")
            }
            return try planChanges(rows, services, restore: restore)
        }
        // Reading and no-op requests do not need an authorization prompt.
        if try changes().isEmpty { return 0 }
        // This executable is a pipe-driven child, not the foreground Tauri app.
        // Register as an accessory app before asking SecurityAgent for UI, so
        // the authorization dialog can take keyboard focus without another click.
        let parent = NSRunningApplication(processIdentifier: getppid())
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        if #available(macOS 14.0, *) { app.activate() }
        else { app.activate(ignoringOtherApps: true) }
        let deadline = Date(timeIntervalSinceNow: 0.5)
        while !NSRunningApplication.current.isActive && Date() < deadline {
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.02))
        }
        defer { parent?.activate(options: []) }
        guard SCPreferencesLock(prefs, true) else { throw failure("网络设置授权未完成或配置被占用") }
        defer { SCPreferencesUnlock(prefs) }
        SCPreferencesSynchronize(prefs)
        // Recheck ownership under the lock, preserving a later VPN/PAC choice.
        let updates = try changes()
        for update in updates {
            guard SCPreferencesPathSetValue(prefs, update.path as CFString, update.proxies as CFDictionary) else {
                throw failure("无法更新网络代理")
            }
        }
        if !updates.isEmpty {
            guard SCPreferencesCommitChanges(prefs) else { throw failure("无法保存网络代理") }
            guard SCPreferencesApplyChanges(prefs) else { throw failure("无法应用网络代理") }
        }
        return updates.count
    }
}

// One JSON request/response per line over private stdin/stdout pipes.
func runSession() {
    var session: ProxySession?
    while let line = readLine() {
        let response: [String: Any]
        do {
            guard let data = line.data(using: .utf8),
                  let request = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rows = request["rows"] as? [[String: Any]], let restore = request["restore"] as? Bool else {
                throw NSError(domain: "Cybercafe", code: 1, userInfo: [NSLocalizedDescriptionKey: "代理请求无效。"])
            }
            if session == nil { session = try ProxySession() }
            response = ["ok": true, "count": try session!.apply(rows, restore: restore)]
        } catch { response = ["ok": false, "error": error.localizedDescription] }
        if let data = try? JSONSerialization.data(withJSONObject: response, options: [.sortedKeys]) {
            FileHandle.standardOutput.write(data)
            FileHandle.standardOutput.write(Data([10]))
        }
    }
}
runSession()
