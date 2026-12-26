import Cocoa
import Security
import UserNotifications

// 10.0: this app talks to the Threadflo HQ worker API (/api/internal/hq-worker/*) and to
// nothing else. The ChatGPT-hosted site, the hidden web view and its cookie session are gone.
// The base URL comes from config.json ("hq", written by install.sh). https only.
// NOTE: these edits were written without a Swift compiler. Build and check on a Mac.

// Features of the retired site (scan, queue, loops, planner, private sync). Mirrors
// SITE_FEATURES in site.mjs. While false their menu items are not built and their
// handlers refuse. The transport below cannot reach their routes either way.
let siteFeatures = false
let retiredNotice = "Not available. This feature needed the retired HQ site."
// The state the worker reports when this Mac is idle and not taking HQ jobs (service.mjs `idle`).
let idleState = "Ready · HQ jobs paused"
// Route allow-list. Node may ask for the first four. enrol and token are called only
// from Swift, so the device secret and the access token never reach Node.
let nodeRoutes: Set<String> = ["claim","heartbeat","report","result","picture"]
let workerRoutes: Set<String> = ["claim","heartbeat","report","result","picture","enrol","token"]
let keychainService = "in.threadflo.hq.companion.worker"
let labels = ["claude":"Claude Code", "cursor":"Cursor", "codex":"Codex on Mac", "gemini":"Gemini on Mac", "local":"Local on Mac", "cloud":"Cloud on Mac"]
// Who builds, reviews and plans HQ jobs on this Mac. Node keeps the choice and checks it.
let builderChoices: [(title:String, builders:[String])] = [("Claude Code and Codex",["claude","codex"]), ("Claude Code, Codex and Gemini",["claude","codex","gemini"]), ("Gemini and Codex",["gemini","codex"]), ("Gemini and Claude Code",["gemini","claude"]),
    ("Cursor builds, Claude Code reviews",["cursor","claude"]), ("Cursor builds, Codex reviews",["cursor","codex"]), ("Cursor builds, Claude Code and Codex review",["cursor","claude","codex"])]
let plannerChoices: [(title:String, planner:String)] = [("Codex (read only)","codex"), ("Claude Code (read only)","claude"), ("Gemini (read only)","gemini")]
// The local model (Ollama on this Mac) is a plain model tag, as local.mjs `modelTag` checks again.
let localModelPattern = "^[a-z0-9][a-z0-9._:-]{0,63}$"
// An open model for simple tasks: off, the local model, or a cloud service's free tier. Node (worker.mjs
// `openModels`) checks the choice again. Only services the Codex CLI can talk to are offered: Cloudflare
// Workers AI is not, because Codex speaks only the Responses API (cloud.mjs says why).
let openChoices: [(title:String, value:String)] = [("Off","off"), ("Local (Ollama)","local"), ("Cloud (OpenRouter)","openrouter")]
// A cloud service's model id, as cloud.mjs `backends.openrouter.model` checks again. At most 96 characters.
let openrouterModelPattern = "^[a-z0-9][a-z0-9._-]*/[a-z0-9][a-z0-9._:-]*$"
// Cloud services with an API key in the keychain. One generic password each, account "cloud-<id>".
let cloudServices: [(id:String, name:String, keys:String)] = [("openrouter","OpenRouter","https://openrouter.ai/settings/keys")]
let defaults = UserDefaults.standard
let root = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Threadflo HQ")

// The device identity: one generic password in the login keychain, created by this app.
// A cloud model's API key is another item of the same service, account "cloud-<service>".
enum Keychain {
    static func query(_ account:String = "device") -> [String:Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: keychainService,
         kSecAttrAccount as String: account]
    }
    static func save(_ data:Data, account:String = "device") -> Bool {
        SecItemDelete(query(account) as CFDictionary)
        var item = query(account)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }
    static func load(account:String = "device") -> Data? {
        var item = query(account)
        item[kSecReturnData as String] = true
        item[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: CFTypeRef?
        guard SecItemCopyMatching(item as CFDictionary, &found) == errSecSuccess else { return nil }
        return found as? Data
    }
    static func clear(account:String = "device") { SecItemDelete(query(account) as CFDictionary) }
}
// The cloud model key of one service, kept only in the keychain. Never in a file, a default or a log.
enum CloudKey {
    static func account(_ service:String) -> String { "cloud-" + service }
    static func known(_ service:String) -> Bool { cloudServices.contains { $0.id == service } }
    static func load(_ service:String) -> String? {
        guard known(service), let data = Keychain.load(account:account(service)),
              let key = String(data:data, encoding:.utf8), valid(key) else { return nil }
        return key
    }
    static func save(_ service:String, _ key:String) -> Bool {
        guard known(service), valid(key), let data = key.data(using:.utf8) else { return false }
        return Keychain.save(data, account:account(service))
    }
    static func clear(_ service:String) { if known(service) { Keychain.clear(account:account(service)) } }
    // Printable, no spaces, 16 to 512 characters: what cloud.mjs `validKey` accepts.
    static func valid(_ key:String) -> Bool {
        (16...512).contains(key.utf8.count) && key.unicodeScalars.allSatisfy { $0.value >= 0x21 && $0.value <= 0x7e }
    }
}

// A redirect could carry the access token to another host. Never follow one.
final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session:URLSession, task:URLSessionTask, willPerformHTTPRedirection response:HTTPURLResponse,
                    newRequest request:URLRequest, completionHandler:@escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

// Notifications this Mac shows about its own HQ jobs. A click opens the job in HQ.
// Not on the main actor: macOS calls these handlers on its own queue.
final class NoticeTaps: NSObject, UNUserNotificationCenterDelegate {
    // macOS asks once whether Threadflo HQ may show notifications. Without it the menu and the dialogs work as before.
    func start() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options:[.alert, .sound]) { _, _ in }
    }
    // Text from Node, already short and screened there (worker.mjs notice). Shown as it is, never run or opened.
    func show(_ notice:[String:Any]) {
        guard let title = notice["title"] as? String, !title.isEmpty, let body = notice["body"] as? String else { return }
        let content = UNMutableNotificationContent()
        content.title = String(title.prefix(80))
        content.body = String(body.prefix(240))
        content.sound = .default
        var id = UUID().uuidString
        if let goal = notice["goal"] as? String, UUID(uuidString:goal) != nil {
            content.userInfo = ["goal":goal]
            // One notification per job: a newer one replaces the older.
            id = "hq-job-" + goal
        }
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier:id, content:content, trigger:nil)) { _ in }
    }
    func userNotificationCenter(_ center:UNUserNotificationCenter, willPresent notification:UNNotification,
                                withCompletionHandler done:@escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .list, .sound])
    }
    func userNotificationCenter(_ center:UNUserNotificationCenter, didReceive response:UNNotificationResponse,
                                withCompletionHandler done:@escaping () -> Void) {
        let goal = response.notification.request.content.userInfo["goal"] as? String
        Task { @MainActor in (NSApp.delegate as? App)?.openJob(goal) }
        done()
    }
}

@MainActor
final class App: NSObject, NSApplicationDelegate {
    let noticeTaps = NoticeTaps()
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let menu = NSMenu()
    let state = NSMenuItem(title:"Starting…", action:nil, keyEquivalent:"")
    let build = NSMenuItem(title:"Checking checkout", action:nil, keyEquivalent:"")
    var verificationItems = [String:NSMenuItem]()
    var activeCheck: (provider:String, id:String)?
    let verificationStatus = NSMenuItem(title:"Verify agents · one check per day", action:nil, keyEquivalent:"")
    // HQ worker queue. `accepting` is the one switch: whether this Mac claims HQ jobs.
    var accepting = defaults.bool(forKey:"acceptHQJobs")
    var acceptItem: NSMenuItem?
    // "Run small jobs without asking", as the worker saved it on this Mac. Off until a person switches it on.
    var smallJobs = false
    var smallItem: NSMenuItem?
    let enrolment = NSMenuItem(title:"Not enrolled", action:nil, keyEquivalent:"")
    var baseURL: URL?
    var device: (id:String, secret:String)?
    var token: (value:String, expires:Date)?
    var minting = [(String?) -> Void]()
    var lease: (goal:String, fence:Int)?
    var beatTimer: Timer?
    var confirmID: Int?
    var team: (builders:[String], planner:String, openModel:String, localModel:String, openrouterModel:String) = (["claude","codex"],"codex","off","qwen2.5-coder:32b","qwen/qwen3-coder:free")
    var teamItems = [NSMenuItem]()
    var openItems = [NSMenuItem]()
    var localModelItem: NSMenuItem?
    var cloudModelItem: NSMenuItem?
    var cloudKeyItem: NSMenuItem?
    var forgetKeyItem: NSMenuItem?
    // "Claude Code · out of tokens until 18:30", one disabled line each, below the Verify items.
    var usageItems = [NSMenuItem]()
    let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration:config, delegate:NoRedirect(), delegateQueue:nil)
    }()
    var loopGrant: String?
    var loopPaths = Set<String>()
    var objectiveBusy = false
    var objectiveToken: String?
    var objectiveJobs = [String:[String:String]]()
    var operationsOn = siteFeatures && defaults.bool(forKey:"continuous7")
    var operationsOption: NSMenuItem?
    var syncOption:NSMenuItem?
    let syncStatus = NSMenuItem(title:"Private sync off",action:nil,keyEquivalent:"")
    var privateSync = siteFeatures && defaults.bool(forKey:"privateSync6")
    let objectiveStatus = NSMenuItem(title:"HQ 10.0 · Ready to preview", action:nil, keyEquivalent:"")
    var child: Process?
    var input: Pipe?
    var buffer = Data()

    func option(_ name:String, _ action:Selector) -> NSMenuItem {
        let line = NSMenuItem(title:name, action:action, keyEquivalent:"")
        line.target = self
        menu.addItem(line)
        return line
    }
    func applicationDidFinishLaunching(_ note: Notification) {
        if NSRunningApplication.runningApplications(withBundleIdentifier:"in.threadflo.hq.companion").count > 1 { NSApp.terminate(nil); return }
        signal(SIGPIPE,SIG_IGN)
        item.button?.title = "HQ"
        item.menu = menu
        menu.autoenablesItems = false
        state.isEnabled = false
        build.isEnabled = false
        verificationStatus.isEnabled = false
        enrolment.isEnabled = false
        menu.addItem(state)
        menu.addItem(build)
        menu.addItem(.separator())
        // HQ worker queue: enrolment, the one accept switch, and a link to HQ.
        menu.addItem(enrolment)
        acceptItem = option("Accept HQ jobs on this Mac",#selector(toggleAccept))
        smallItem = option("Run small jobs without asking", #selector(toggleSmallJobs))
        _ = option("Enrol this Mac…",#selector(enrol))
        _ = option("Open HQ",#selector(openHQ))
        menu.addItem(.separator())
        objectiveStatus.isEnabled = false
        syncStatus.isEnabled = false
        if siteFeatures {
            // Retired with the site. Not built while siteFeatures is false.
            syncStatus.title = privateSync ? "Connecting to private HQ…" : "Private sync off"
            menu.addItem(syncStatus)
            syncOption = option("Sync results and plan with HQ",#selector(toggleSync))
            syncOption?.state = privateSync ? .on : .off
            operationsOption = option("Continuous discovery",#selector(toggleOperations))
            operationsOption?.state = operationsOn ? .on : .off
            _ = option("Approve loop…",#selector(reviewLoop))
            _ = option("Review work queue…",#selector(reviewQueue))
            _ = option("Open release candidates",#selector(openCandidates))
            _ = option("Review selected plan…",#selector(reviewSelected))
            menu.addItem(.separator())
        }
        menu.addItem(objectiveStatus)
        _ = option("Continue saved batch…", #selector(continueSaved))
        _ = option("Review saved patches only…", #selector(retrySaved))
        _ = option("Open latest saved-batch report", #selector(reportSaved))
        _ = option("Preview V5 drill…", #selector(drillV5))
        _ = option("Review V5 objective from clipboard…", #selector(pasteV5))
        _ = option("Open latest objective report", #selector(reportV5))
        _ = option("Copy latest V5 follow-up", #selector(followupV5))
        _ = option("Stop HQ job, batch or objective", #selector(stopV5))
        menu.addItem(.separator())
        _ = option("Pause HQ jobs", #selector(pause))
        _ = option("Check now", #selector(check))
        menu.addItem(.separator())
        menu.addItem(verificationStatus)
        for key in ["codex","cursor","claude","gemini","local","cloud"] {
            let entry = option("Verify " + (labels[key] ?? key), #selector(verifyAgent(_:)))
            entry.representedObject = key
            verificationItems[key] = entry
        }
        // HQ job agents: builders and reviewers in turn, and the read-only planner for prose goals.
        let agentsItem = NSMenuItem(title:"HQ job agents", action:nil, keyEquivalent:"")
        let agentsMenu = NSMenu()
        agentsMenu.autoenablesItems = false
        let buildHeading = NSMenuItem(title:"Build and review", action:nil, keyEquivalent:"")
        buildHeading.isEnabled = false
        agentsMenu.addItem(buildHeading)
        for choice in builderChoices {
            let entry = NSMenuItem(title:choice.title, action:#selector(chooseBuilders(_:)), keyEquivalent:"")
            entry.target = self
            entry.representedObject = choice.builders
            agentsMenu.addItem(entry)
            teamItems.append(entry)
        }
        agentsMenu.addItem(.separator())
        let planHeading = NSMenuItem(title:"Plan prose goals with", action:nil, keyEquivalent:"")
        planHeading.isEnabled = false
        agentsMenu.addItem(planHeading)
        for choice in plannerChoices {
            let entry = NSMenuItem(title:choice.title, action:#selector(choosePlanner(_:)), keyEquivalent:"")
            entry.target = self
            entry.representedObject = choice.planner
            agentsMenu.addItem(entry)
            teamItems.append(entry)
        }
        // An open model builds simple tasks only, and a subscription agent reviews each one. Off until its
        // Verify passes: Verify Local on Mac for the local model, Verify Cloud on Mac for a cloud service.
        agentsMenu.addItem(.separator())
        let openHeading = NSMenuItem(title:"Open model for simple tasks", action:nil, keyEquivalent:"")
        openHeading.isEnabled = false
        agentsMenu.addItem(openHeading)
        for choice in openChoices {
            let entry = NSMenuItem(title:choice.title, action:#selector(chooseOpenModel(_:)), keyEquivalent:"")
            entry.target = self
            entry.representedObject = choice.value
            agentsMenu.addItem(entry)
            openItems.append(entry)
        }
        agentsMenu.addItem(.separator())
        let modelEntry = NSMenuItem(title:"Local model: " + team.localModel + "…", action:#selector(chooseLocalModel), keyEquivalent:"")
        modelEntry.target = self
        agentsMenu.addItem(modelEntry)
        localModelItem = modelEntry
        let cloudEntry = NSMenuItem(title:"OpenRouter model: " + team.openrouterModel + "…", action:#selector(chooseCloudModel), keyEquivalent:"")
        cloudEntry.target = self
        agentsMenu.addItem(cloudEntry)
        cloudModelItem = cloudEntry
        // The key lives in the keychain only. These two items never show it.
        let keyEntry = NSMenuItem(title:"Cloud model key…", action:#selector(setCloudKey), keyEquivalent:"")
        keyEntry.target = self
        agentsMenu.addItem(keyEntry)
        cloudKeyItem = keyEntry
        let forgetEntry = NSMenuItem(title:"Forget cloud model key", action:#selector(forgetCloudKey), keyEquivalent:"")
        forgetEntry.target = self
        agentsMenu.addItem(forgetEntry)
        forgetKeyItem = forgetEntry
        agentsItem.submenu = agentsMenu
        menu.addItem(agentsItem)
        showTeam()
        menu.addItem(.separator())
        _ = option("Show session folders", #selector(folders))
        _ = option("Forget this Mac’s enrolment…", #selector(disconnect))
        _ = option("Quit until next login", #selector(quit))
        loadBase()
        loadDevice()
        refreshEnrolment()
        // The lease is also kept alive from here, so a busy worker process cannot let it lapse.
        let timer = Timer(timeInterval:20, target:self, selector:#selector(beat), userInfo:nil, repeats:true)
        RunLoop.main.add(timer, forMode:.common)
        beatTimer = timer
        launch()
        NSWorkspace.shared.notificationCenter.addObserver(self, selector:#selector(wake(_:)), name:NSWorkspace.didWakeNotification, object:nil)
        noticeTaps.start()
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication) -> Bool { false }
    func applicationWillTerminate(_ note: Notification) {
        try? input?.fileHandleForWriting.close()
    }
    // ---- HQ worker transport -------------------------------------------------
    // config.json "hq" must be a bare https origin. Anything else means "not configured".
    func loadBase() {
        baseURL = nil
        guard let data = try? Data(contentsOf:root.appendingPathComponent("config.json")),
              let config = (try? JSONSerialization.jsonObject(with:data)) as? [String:Any],
              let text = config["hq"] as? String, !text.isEmpty,
              let parts = URLComponents(string:text), parts.scheme == "https",
              let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil, parts.path.isEmpty || parts.path == "/",
              let url = URL(string:"https://" + host + (parts.port.map { ":" + String($0) } ?? "")) else { return }
        baseURL = url
    }
    func loadDevice() {
        device = nil
        guard let data = Keychain.load(),
              let saved = (try? JSONSerialization.jsonObject(with:data)) as? [String:String],
              let id = saved["deviceId"], UUID(uuidString:id) != nil,
              let secret = saved["deviceSecret"], secret.hasPrefix("tfw_") else { return }
        device = (id,secret)
    }
    func refreshEnrolment() {
        if let base = baseURL {
            enrolment.title = device == nil ? "Not enrolled · " + (base.host ?? "") : "Enrolled · " + (base.host ?? "")
        } else {
            enrolment.title = "Not enrolled · no HQ address (run install.sh)"
        }
        acceptItem?.state = accepting ? .on : .off
    }
    // One POST to one of the seven worker routes on the configured host. The body is sent as
    // given and the reply bytes are handed back untouched. Never logs a body, token or secret.
    func post(_ route:String, _ body:Data, bearer:String?, timeout:TimeInterval, _ done:@escaping (Int,Data) -> Void) {
        guard workerRoutes.contains(route), let base = baseURL,
              let url = URL(string:"/api/internal/hq-worker/" + route, relativeTo:base)?.absoluteURL,
              url.scheme == "https", url.host == base.host, url.port == base.port else { done(0,Data()); return }
        var request = URLRequest(url:url, cachePolicy:.reloadIgnoringLocalCacheData, timeoutInterval:timeout)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField:"Content-Type")
        if let bearer = bearer { request.setValue("Bearer " + bearer, forHTTPHeaderField:"Authorization") }
        session.dataTask(with:request) { data, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let reply = data ?? Data()
            DispatchQueue.main.async { done(status,reply) }
        }.resume()
    }
    // Access tokens last 15 minutes. Mint one from the keychain secret when needed. Node never sees either.
    func withToken(_ use:@escaping (String?) -> Void) {
        if let current = token, current.expires.timeIntervalSinceNow > 60 { use(current.value); return }
        guard let d = device,
              let body = try? JSONSerialization.data(withJSONObject:["deviceId":d.id,"deviceSecret":d.secret]) else { use(nil); return }
        minting.append(use)
        if minting.count > 1 { return }
        post("token", body, bearer:nil, timeout:20) { [weak self] status, data in
            guard let self = self else { return }
            var value: String? = nil
            if status == 200, let reply = (try? JSONSerialization.jsonObject(with:data)) as? [String:Any],
               let access = reply["accessToken"] as? String, !access.isEmpty {
                // Refresh well inside the server's 15 minutes instead of trusting a parsed date.
                self.token = (access, Date().addingTimeInterval(12*60))
                value = access
            } else {
                self.token = nil
            }
            let waiting = self.minting
            self.minting.removeAll()
            for next in waiting { next(value) }
        }
    }
    func authorized(_ route:String, _ body:Data, retry:Bool, _ done:@escaping (Int,Data) -> Void) {
        withToken { [weak self] value in
            guard let self = self, let value = value else { done(401,Data()); return }
            self.post(route, body, bearer:value, timeout:route == "claim" ? 35 : 20) { [weak self] status, data in
                // A 401 may only mean the token aged out. Mint once more, then give up.
                if status == 401, retry, let self = self {
                    self.token = nil
                    self.authorized(route, body, retry:false, done)
                    return
                }
                done(status,data)
            }
        }
    }
    // A single-line JSON reply, or nil. Passed to Node byte for byte: the plan digest
    // depends on the key order HQ sent, and JSONSerialization would not keep it.
    func intact(_ data:Data) -> Data? {
        guard !data.isEmpty, !data.contains(10), !data.contains(13),
              (try? JSONSerialization.jsonObject(with:data, options:[.fragmentsAllowed])) != nil else { return nil }
        return data
    }
    func emit(_ head:String, _ status:Int, _ data:Data, _ tail:String) {
        let reply = intact(data)
        var line = Data((head + String(reply == nil && status == 200 ? 502 : status)).utf8)
        if let reply = reply { line.append(Data(",\"data\":".utf8)); line.append(reply) }
        line.append(Data((tail + "\n").utf8))
        try? input?.fileHandleForWriting.write(contentsOf:line)
    }
    // A request from Node: one of five routes and a JSON body as text.
    func call(_ n:Int, _ route:String, _ payload:String) {
        let head = "{\"n\":" + String(n) + ",\"status\":"
        guard nodeRoutes.contains(route), let body = payload.data(using:.utf8), body.count <= 262144 else { emit(head,403,Data(),"}"); return }
        guard baseURL != nil, device != nil else { emit(head,401,Data(),"}"); return }
        authorized(route, body, retry:true) { [weak self] status, data in self?.emit(head,status,data,"}") }
    }
    // Background heartbeat for the lease Node last announced. The answer goes to Node,
    // which decides what a pause, a cancel or a lost claim means.
    @objc func beat() {
        guard let held = lease, baseURL != nil, device != nil,
              let body = try? JSONSerialization.data(withJSONObject:["goal":held.goal,"fence":held.fence] as [String:Any]) else { return }
        authorized("heartbeat", body, retry:true) { [weak self] status, data in
            guard let self = self, let now = self.lease, now.goal == held.goal, now.fence == held.fence else { return }
            self.emit("{\"beat\":{\"goal\":\"" + held.goal + "\",\"fence\":" + String(held.fence) + ",\"status\":", status, data, "}}")
        }
    }
    @objc func openHQ() {
        guard let base = baseURL else { explain("No HQ address is set. Run install.sh again with the HQ address."); return }
        NSWorkspace.shared.open(base)
    }
    // A clicked notification opens its job in HQ. Only the configured HQ origin and a job id are used.
    func openJob(_ goal:String?) {
        guard let base = baseURL, let goal = goal, UUID(uuidString:goal) != nil,
              var parts = URLComponents(url:base, resolvingAgainstBaseURL:false) else { openHQ(); return }
        parts.path = "/internal/control-room/map"
        parts.queryItems = [URLQueryItem(name:"area", value:"work"), URLQueryItem(name:"job", value:goal)]
        if let url = parts.url { NSWorkspace.shared.open(url) }
    }
    @objc func toggleAccept() {
        guard !objectiveBusy, activeCheck == nil else { return }
        if accepting { accepting = false; check(); return }
        guard baseURL != nil, device != nil else { explain("Enrol this Mac in HQ first."); return }
        let alert = NSAlert()
        alert.messageText = "Accept HQ jobs on this Mac?"
        alert.informativeText = "This Mac will claim one job at a time from HQ and plan it here. A V5 objective is planned from committed files with no agent. A prose goal is planned by one read-only agent start in a throwaway clone. Nothing runs until a founder approves the exact plan in HQ and a person confirms the same plan on this Mac. If you switch on Run small jobs without asking, small jobs skip that click. A run uses the accounts chosen under HQ job agents. When the approved plan says so, or a founder asks in HQ, a finished result opens a draft pull request with this Mac's GitHub sign-in, and this Mac checks it against main. It merges one only after a founder pressed Merge in HQ or Slack for exactly that commit, or when it is a small improvement HQ started itself and a founder allows that in HQ for this Mac. Otherwise patches stay on this Mac."
        alert.addButton(withTitle:"Accept jobs")
        alert.addButton(withTitle:"Cancel")
        NSApp.activate(ignoringOtherApps:true)
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        accepting = true
        check()
    }
    // A person's choice at this Mac. Node keeps it and decides which jobs are small (size.mjs). HQ cannot change it.
    @objc func toggleSmallJobs() {
        guard child != nil else { explain("The worker is not running. Try again in a minute."); return }
        if smallJobs { send(["smallJobs":false]); return }
        let alert = NSAlert()
        alert.messageText = "Run small jobs without asking on this Mac?"
        alert.informativeText = "A small job starts here as soon as a founder approves its exact plan, in HQ, in Slack or in a connected chat. This Mac decides what is small: at most 2 tasks and 12 agent starts, and no files about money, stock, sign-in, access, the database, server code or settings, none of the app's own tests and no outside model. Jobs that only read count as small. Every other job still asks here once. You get a notification when one starts, and Stop still works. What a founder asked for ends in a draft pull request, and merging that always needs a founder's press on Merge. One exception: on Work in HQ, the founder who enrolled this Mac can let HQ improve itself with it. HQ then starts, approves and merges small changes of its own here, to screens and styles only, and never releases the app to shops. Agents use this Mac's accounts, so plan limits or paid usage may apply."
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:"Run small jobs without asking")
        NSApp.activate(ignoringOtherApps:true)
        guard alert.runModal() == .alertSecondButtonReturn else { return }
        send(["smallJobs":true])
    }
    @objc func enrol() {
        guard !objectiveBusy, activeCheck == nil, lease == nil else { explain("Finish the current work first."); return }
        guard let base = baseURL else { explain("No HQ address is set. Run install.sh again with the HQ address."); return }
        let alert = NSAlert()
        alert.messageText = device == nil ? "Enrol this Mac in HQ" : "Enrol this Mac again?"
        alert.informativeText = "In HQ, create a one-time code for a new Mac. It works once and expires after 10 minutes. Enter it here with a name the founders will recognise. HQ: " + (base.host ?? "") + (device == nil ? "" : ". Enrolling again replaces this Mac’s key. Revoke the old entry in HQ.")
        let code = NSTextField(frame:NSRect(x:0,y:34,width:320,height:26))
        code.placeholderString = "One-time code (6 characters)"
        let name = NSTextField(frame:NSRect(x:0,y:0,width:320,height:26))
        name.placeholderString = "Name for this Mac"
        name.stringValue = Host.current().localizedName ?? "Mac"
        let box = NSView(frame:NSRect(x:0,y:0,width:320,height:62))
        box.addSubview(code)
        box.addSubview(name)
        alert.accessoryView = box
        alert.addButton(withTitle:"Enrol")
        alert.addButton(withTitle:"Cancel")
        NSApp.activate(ignoringOtherApps:true)
        alert.window.initialFirstResponder = code
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        let entered = code.stringValue.uppercased().filter { $0.isLetter || $0.isNumber }
        let label = String(name.stringValue.trimmingCharacters(in:.whitespacesAndNewlines).prefix(60))
        guard entered.count == 6, !label.isEmpty,
              let body = try? JSONSerialization.data(withJSONObject:["code":entered,"name":label]) else {
            explain("Enter the 6-character code and a name."); return
        }
        post("enrol", body, bearer:nil, timeout:20) { [weak self] status, data in
            guard let self = self else { return }
            guard status == 200, let reply = (try? JSONSerialization.jsonObject(with:data)) as? [String:Any],
                  let id = reply["deviceId"] as? String, UUID(uuidString:id) != nil,
                  let secret = reply["deviceSecret"] as? String, secret.hasPrefix("tfw_"),
                  let access = reply["accessToken"] as? String, !access.isEmpty else {
                self.explain(status == 400 ? "HQ did not accept that code. A code works once and expires after 10 minutes. Create a new one in HQ." : "Could not reach HQ. Nothing was saved.")
                return
            }
            guard let saved = try? JSONSerialization.data(withJSONObject:["deviceId":id,"deviceSecret":secret]), Keychain.save(saved) else {
                self.explain("HQ enrolled this Mac but the key could not be stored in the keychain. Revoke the new entry in HQ and try again.")
                return
            }
            self.device = (id,secret)
            self.token = (access, Date().addingTimeInterval(12*60))
            self.refreshEnrolment()
            self.check()
            self.explain("This Mac is enrolled. Verify Claude Code and Codex, then choose Accept HQ jobs on this Mac.")
        }
    }
    // The on-Mac approval for an HQ job. Runs from a run-loop perform, not a main-queue
    // block, so replies and heartbeats keep flowing while the dialog is open.
    @objc func confirmHQ(_ request:NSDictionary) {
        guard let id = request["id"] as? Int else { return }
        guard !objectiveBusy, confirmID == nil,
              let digest = request["digest"] as? String, digest.count == 64,
              digest.allSatisfy({ $0.isHexDigit && !$0.isUppercase }),
              let goal = request["goal"] as? String, UUID(uuidString:goal) != nil,
              let text = request["text"] as? String, !text.isEmpty,
              let count = request["count"] as? Int, (1...4).contains(count) else {
            send(["confirmReply":["id":id,"ok":false] as [String:Any]]); return
        }
        let planned = request["planned"] as? Bool == true
        // A judge job only reads: two agents judge one map item against its manifesto.
        let assess = request["assess"] as? Bool == true
        let sentTo = String((request["sentTo"] as? String ?? "").prefix(240))
        // A loop runs more than once on this one confirmation: its own limits replace the usual sentence.
        let loop = String((request["loop"] as? String ?? "").prefix(400))
        let bounds: String = loop.isEmpty ? "Up to \(6*count) starts, two corrections per task (one for a task an open model builds), 45 minutes." : loop
        let alert = NSAlert()
        alert.messageText = assess ? "Let two agents judge this item, read only?" : "Run the plan approved in HQ?"
        alert.informativeText = assess ? "This exact plan is already approved in HQ. Plan digest " + String(digest.prefix(12)) + ". This job only reads and judges. Two different agents each read a throwaway clone of this commit and judge the item against its manifesto. Two starts, 10 minutes each. No file is changed and nothing is built, pushed, merged or deployed. Plan limits or paid usage may apply. Estimates do not confirm charges. No dollar cap. The verdict is a suggestion: only a founder approves a rating." : "This exact plan is already approved in HQ. Plan digest " + String(digest.prefix(12)) + ". Confirm the same plan here to run it on this Mac. " + (planned ? "This Mac planned it from a prose goal with one read-only agent start: check that the objective below does what the goal asks. " : "") + (sentTo.isEmpty ? "" : sentTo + " ") + "The agents named in the plan can read committed files and build isolated drafts. " + bounds + " Plan limits or paid usage may apply. Estimates do not confirm charges. No dollar cap. The plan below says whether a finished result opens a draft pull request or stays on this Mac. No merge or deployment."
        alert.accessoryView = detailBox("Plan digest (SHA-256). It must match the digest shown in HQ.\n" + digest + "\nHQ job " + goal + "\n\n" + text, height:305, footer:0)
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:assess ? "Judge, read only" : "Run approved plan")
        // A steward job only reads and reports: no agent starts. Same two approvals, its own wording.
        if request["steward"] as? Bool == true {
            alert.messageText = "Run this read-only check on this Mac?"
            alert.informativeText = "This exact plan is already approved in HQ. Plan digest " + String(digest.prefix(12)) + ". This job only reads and reports. No agent or model starts. It runs this repository's own checking code in a throwaway clone of this commit, and a GitHub check reads through the gh command already signed in on this Mac. No file is changed and nothing is built, pushed, merged or deployed. No database is contacted. The report is a suggestion: only a founder decides what to do with it."
            alert.buttons.last?.title = "Run check, read only"
        }
        confirmID = id
        NSSound.beep()
        NSApp.requestUserAttention(.criticalRequest)
        NSApp.activate(ignoringOtherApps:true)
        let answer = alert.runModal()
        // Node withdraws the request on a pause, a cancel, a lost claim or its time limit.
        let current = confirmID == id
        confirmID = nil
        guard answer == .alertSecondButtonReturn, current, !objectiveBusy else {
            send(["confirmReply":["id":id,"ok":false] as [String:Any]]); return
        }
        objectiveBusy = true
        objectiveStatus.title = "HQ job · starting the approved plan…"
        send(["confirmReply":["id":id,"ok":true] as [String:Any]])
    }
    @objc func folders(){ NSWorkspace.shared.open(FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Threadflo-HQ-sessions")) }
    @objc func wake(_ note:Notification){ check(); beat() }
    @objc func quit(){ if objectiveBusy { explain("Finish or stop V5 before quitting."); return }; NSApp.terminate(nil) }
    @objc func pause(){ if objectiveBusy { stopV5();return }; accepting = false; check() }
    @objc func retrySaved(){ promptSaved(false) }
    @objc func continueSaved(){ promptSaved(true) }
    func promptSaved(_ correction:Bool){
        guard !objectiveBusy, activeCheck == nil, child != nil, !accepting,
              state.title == idleState else {
            explain("Choose Pause HQ jobs and wait for " + idleState + "."); return
        }
        let prompt = NSAlert()
        prompt.messageText = correction ? "Continue saved batch" : "Review saved patches only"
        prompt.informativeText = "Enter the stopped V4 session ID or V5 component session ID. Preview reads local receipts only."
        let input = NSTextField(frame:NSRect(x:0,y:0,width:380,height:28))
        input.placeholderString = "Session UUID"
        if correction, let data = try? Data(contentsOf:root.appendingPathComponent("last-review.json")),
           let ref = (try? JSONSerialization.jsonObject(with:data)) as? [String:Any],
           let key = ref["id"] as? String, UUID(uuidString:key) != nil {
            let path = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Threadflo-HQ-sessions").appendingPathComponent("review-" + key).appendingPathComponent("review-run.json")
            if let bytes = try? Data(contentsOf:path),
               let record = (try? JSONSerialization.jsonObject(with:bytes)) as? [String:Any],
               let old = record["session"] as? String, UUID(uuidString:old) != nil { input.stringValue = old }
        }
        prompt.accessoryView = input
        prompt.addButton(withTitle:"Preview")
        prompt.addButton(withTitle:"Cancel")
        NSApp.activate(ignoringOtherApps:true)
        prompt.window.initialFirstResponder = input
        guard prompt.runModal() == .alertFirstButtonReturn else {return}
        let value = input.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
        guard let id = UUID(uuidString:value) else {explain("Enter a valid session UUID.");return}
        objectiveBusy = true
        objectiveStatus.title = "HQ 10.0 · Checking saved drafts…"
        send(["reviewPreview":id.uuidString.lowercased(),"continuation":correction])
    }
    @objc func reportSaved(){
        let latest = root.appendingPathComponent("last-review.json")
        guard let data = try? Data(contentsOf:latest),
              let row = (try? JSONSerialization.jsonObject(with:data)) as? [String:Any],
              let id = row["id"] as? String, UUID(uuidString:id) != nil else {explain("No saved-batch report yet.");return}
        let prefix = (row["continuation"] as? Bool) == true ? "" : "review-"
        let folder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Threadflo-HQ-sessions").appendingPathComponent(prefix + id)
        let report = folder.appendingPathComponent("Report.txt")
        NSWorkspace.shared.open(FileManager.default.fileExists(atPath:report.path) ? report : folder)
    }
    @objc func toggleSync(){
        guard siteFeatures else {explain(retiredNotice);return}
        guard !objectiveBusy, activeCheck == nil, !accepting else {explain("Pause HQ jobs and finish current work first.");return}
        if !privateSync {
            let d = NSAlert()
            d.messageText = "Connect this Mac to your private Living Map?"
            d.informativeText = "Sync the latest saved batch and objective, future results, timings, reported token counts, compute estimates, benchmark results, review summaries and passing patch text to your signed-in HQ. Use only a trusted checkout free of secrets. Screening is best effort. HQ goals can request local read-only scans of committed backend code while pickup is paused. No paid starts without a separate approval. Turning sync off stops future transfers after any in-flight request."
            d.addButton(withTitle:"Cancel")
            d.addButton(withTitle:"Enable private sync")
            guard d.runModal() == .alertSecondButtonReturn else{return}
        }
        privateSync.toggle()
        defaults.set(privateSync,forKey:"privateSync6")
        syncOption?.state = privateSync ? .on : .off
        syncStatus.title = privateSync ? "Connecting to private HQ…" : "Private sync off"
        check()
    }
    @objc func openLoops(){ openHQ() }
    func showLoop(_ message:String){
        NSSound.beep()
        NSApp.requestUserAttention(.criticalRequest)
        let alert=NSAlert()
        alert.messageText="Threadflo HQ · Loop update"
        alert.informativeText=message
        alert.addButton(withTitle:"Open Loops")
        alert.addButton(withTitle:"Later")
        NSApp.activate(ignoringOtherApps:true)
        if alert.runModal() == .alertFirstButtonReturn { openLoops() }
    }
    @objc func openCandidates(){
        NSWorkspace.shared.open(FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Threadflo-HQ-sessions"))
    }
    @objc func toggleOperations(){
        guard siteFeatures else {explain(retiredNotice);return}
        guard privateSync, !objectiveBusy, activeCheck == nil, !accepting else {explain("Enable private sync and pause HQ jobs first.");return}
        if !operationsOn {
            let d=NSAlert()
            d.messageText="Enable continuous discovery?"
            d.informativeText="Inspect committed files and local branch references every 30 minutes while connected. Sync ranked findings, file and branch names, dependency summaries, resource counts and draft references to private HQ. This starts no paid agents. Use only a trusted checkout."
            d.addButton(withTitle:"Cancel")
            d.addButton(withTitle:"Enable discovery")
            guard d.runModal() == .alertSecondButtonReturn else{return}
        }
        operationsOn.toggle()
        defaults.set(operationsOn,forKey:"continuous7")
        operationsOption?.state = operationsOn ? .on : .off
        check()
    }
    @objc func reviewLoop(){
        guard siteFeatures else {explain(retiredNotice);return}
        guard operationsOn, privateSync, !objectiveBusy, activeCheck == nil, child != nil, !accepting, state.title == idleState else {explain("Enable private sync and Continuous discovery. Pause HQ jobs first.");return}
        objectiveBusy=true
        objectiveStatus.title="HQ 10.0 · Preparing loop approval…"
        send(["loopPreview":true])
    }
    @objc func reviewQueue(){
        guard siteFeatures else {explain(retiredNotice);return}
        guard operationsOn, privateSync, !objectiveBusy, activeCheck == nil, child != nil, !accepting, state.title == idleState else {explain("Enable private sync and Continuous discovery. Pause HQ jobs first.");return}
        objectiveBusy=true
        objectiveStatus.title="HQ 10.0 · Preparing queue preview…"
        send(["deskPreview":true])
    }
    @objc func reviewSelected(){
        guard siteFeatures else {explain(retiredNotice);return}
        guard privateSync, !objectiveBusy, activeCheck == nil, child != nil, !accepting, state.title == idleState else {explain("Enable private sync and pause HQ jobs before previewing a plan.");return}
        objectiveBusy=true
        objectiveStatus.title="HQ 10.0 · Checking the selected plan…"
        send(["planPreview":true])
    }
    @objc func drillV5(){
        guard let url = Bundle.main.url(forResource:"drill",withExtension:"txt"),
              let text = try? String(contentsOf:url,encoding:.utf8) else {explain("Missing V5 drill.");return}
        previewV5(text)
    }
    @objc func pasteV5(){
        guard let text = NSPasteboard.general.string(forType:.string), text.hasPrefix("HQ V5: objective") else {
            explain("Copy an HQ V5: objective plan first. See the V5 README for an example.");return
        }
        previewV5(text)
    }
    func previewV5(_ text:String){
        guard !objectiveBusy, activeCheck == nil, child != nil, !accepting,
              state.title == idleState else {
            explain("Finish active work and choose Pause HQ jobs. Wait for " + idleState + ".");return
        }
        guard text.utf16.count <= 9000 else {explain("Objective exceeds 9,000 characters.");return}
        objectiveBusy = true
        objectiveStatus.title = "HQ 10.0 · Checking scope and components…"
        send(["objectivePreview":text])
    }
    func confirmV5(_ offer:[String:Any], reviewOnly:Bool = false){
        let loop = offer["loop"] as? Bool == true
        let desk = offer["desk"] as? Bool == true
        let release = desk && (offer["release"] as? Bool == true)
        let jobs = offer["jobs"] as? [[String:String]] ?? []
        let paths = offer["paths"] as? [String] ?? []
        guard objectiveBusy, let token = offer["token"] as? String, UUID(uuidString:token) != nil,
              let summary = offer["preview"] as? String,
              (!loop || ((1...4).contains(paths.count) && Set(paths).count == paths.count
                         && paths.allSatisfy({ !$0.isEmpty && summary.contains($0) }))),
              ((reviewOnly || release || loop) ? jobs.isEmpty : (1...3).contains(jobs.count)),
              let count = offer["count"] as? Int, (1...4).contains(count) else {
            objectiveBusy = false
            objectiveStatus.title = "HQ · Preview cancelled"
            return
        }
        let alert = NSAlert()
        let correction = reviewOnly && (offer["continuation"] as? Bool) == true
        alert.messageText = reviewOnly ? "Confirm review only" : "Review V5 objective"
        alert.informativeText = reviewOnly ? "Up to \(count) reviewer starts. Reviewers receive the draft and may read the isolated checkout. Plan limits or paid usage may apply. Estimates do not confirm charges. No dollar cap. No builds, corrections, approvals or HQ changes. Verify the patch hashes below." : "Records the listed sessions on this Mac, in order. Claude Code and Codex can read committed files and build isolated drafts. Check the plan and account limits. Plan limits or paid usage may apply. Estimates do not confirm charges. No dollar cap. Independent tasks continue when a task needs attention. Limit 45 minutes. No merge or deployment."
        if loop {
            alert.messageText="Approve this loop?"
            alert.informativeText="Review the goal, prompt, limits and each file below. Each build, review or correction uses a start. Charges may apply without a dollar cap. Keep this Mac awake. Stop from HQ or this menu."
        }
        if loop && offer["replay"] as? Bool == true {
            alert.messageText="Approve local replay?"
            alert.informativeText="Check the exact patch hashes and destination below. No agent starts. The Mac will verify all selected drafts together."
        }
        if desk {alert.messageText="Approve exact queue entry?"}
        if release {
            alert.messageText="Assemble local candidate?"
            alert.informativeText="Replays selected patches or Git branches in isolation. No paid agents, merge into your checkout or deployment."
        }
        if correction {
            alert.messageText = "Continue saved batch with corrections?"
            alert.informativeText = "Send the saved drafts and findings to the listed accounts. Up to two corrections per task, each independently reviewed. Check the launch limit below. Plan limits or paid usage may apply. Estimates do not confirm charges. No dollar cap. Limit 45 minutes. No change to the original session, merge or release."
        }
        // Let the full prompt, paths and digests wrap inside a scrollable approval.
        let spare = (NSScreen.main?.visibleFrame.height ?? 720) - 380
        let height: CGFloat = loop ? max(150, min(380, spare)) : 305
        let footer: CGFloat = loop ? 0 : 40
        let box = detailBox((reviewOnly || loop) ? summary : summary + "\n\nExact session requests\n\n" + jobs.compactMap { $0["request"] }.joined(separator:"\n\n"), height:height, footer:footer)
        let extra = NSButton(checkboxWithTitle:"Allow two corrections per task (up to \(6*count) starts instead of \(2*count))",target:nil,action:nil)
        extra.frame = NSRect(x:0,y:2,width:510,height:30)
        extra.state = desk ? .off : .on
        if !reviewOnly && !release && !loop { box.addSubview(extra) }
        alert.accessoryView = box
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:loop ? "Approve loop" : release ? "Assemble locally" : correction ? "Continue with corrections" : (reviewOnly ? "Run reviews only" : "Run objective"))
        NSApp.activate(ignoringOtherApps:true)
        guard alert.runModal() == .alertSecondButtonReturn, objectiveBusy else {
            objectiveBusy = false
            objectiveStatus.title = "HQ · Preview cancelled"
            check()
            return
        }
        if loop {
            loopGrant=token
            loopPaths=Set(paths)
            objectiveStatus.title="HQ · Loop active"
            send(["loopStart":token])
            return
        }
        if reviewOnly {
            objectiveStatus.title = correction ? "V5.1 · Continuing batch…" : "HQ 10.0 · Starting review only…"
            send(["reviewStart":token,"continuation":correction])
            return
        }
        objectiveToken = token
        for entry in jobs {
            if let id = entry["id"] {objectiveJobs[id] = entry}
        }
        objectiveStatus.title = "HQ 10.0 · Starting approved objective…"
        if desk {send(["deskStart":token,"repairs":extra.state == .on])} else {send(["objectiveStart":token,"repairs":extra.state == .on])}
    }
    // The scrollable text of the V5 approval dialog, shared with the HQ job approval.
    func detailBox(_ text:String, height:CGFloat, footer:CGFloat) -> NSView {
        let box = NSView(frame:NSRect(x:0,y:0,width:510,height:height + footer))
        let scroll = NSScrollView(frame:NSRect(x:0,y:footer,width:510,height:height))
        scroll.hasVerticalScroller = true
        scroll.borderType = .bezelBorder
        let size = scroll.contentSize
        let details = NSTextView(frame:NSRect(origin:.zero,size:size))
        details.minSize = NSSize(width:0,height:size.height)
        details.maxSize = NSSize(width:size.width,height:100000)
        details.autoresizingMask = [.width]
        details.textContainer?.containerSize = NSSize(width:size.width,height:100000)
        details.isEditable = false
        details.isVerticallyResizable = true
        details.isHorizontallyResizable = false
        details.textContainer?.widthTracksTextView = true
        details.font = NSFont.systemFont(ofSize:13)
        details.string = text
        scroll.documentView = details
        details.sizeToFit()
        details.scrollRangeToVisible(NSRange(location:0,length:0))
        box.addSubview(scroll)
        return box
    }
    @objc func stopV5(){
        if !objectiveBusy { return }
        objectiveStatus.title = "HQ 10.0 · Stopping…"
        send(["objectiveStop":true])
    }
    @objc func reportV5(){ readV5(false) }
    @objc func followupV5(){ readV5(true) }
    func readV5(_ followup:Bool){
        let latest = root.appendingPathComponent("last-objective.json")
        guard let data = try? Data(contentsOf:latest),
              let row = (try? JSONSerialization.jsonObject(with:data)) as? [String:String],
              let id = row["id"], UUID(uuidString:id) != nil else {explain("No objective report yet. For a saved review, choose Open latest saved-batch report.");return}
        let folder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Threadflo-HQ-sessions")
        let result = folder.appendingPathComponent("objective-" + id)
        if followup {
            guard let text = try? String(contentsOf:result.appendingPathComponent("Follow-up.txt"),encoding:.utf8) else {explain("No follow-up available.");return}
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text,forType:.string)
            explain("Copied the review request. Paste it in your Threadflo chat. No new work was started.")
        } else {
            NSWorkspace.shared.open(result.appendingPathComponent("Report.txt"))
        }
    }
    @objc func explainLater(_ text:NSString){ explain(text as String) }
    func explain(_ text:String){
        let message = NSAlert()
        message.messageText = text
        message.addButton(withTitle:"OK")
        message.runModal()
    }
    @objc func verifyAgent(_ sender:NSMenuItem){
        guard !objectiveBusy else { return }
        guard let p = sender.representedObject as? String, let name = labels[p], activeCheck == nil else {return}
        guard child != nil, !accepting, state.title == idleState else {
            explain("Choose Pause HQ jobs, then wait for " + idleState + ".");return
        }
        let alert = NSAlert()
        alert.messageText = "Verify " + name + " with one synthetic task?"
        alert.informativeText = "Records one check on this Mac. Nothing is sent to HQ. One local CLI run, up to two minutes. This can use your allowance or incur charges. Confirm your account and disable paid overages first. No code changes or automatic retries."
        if p == "cursor" {
            alert.informativeText += " Cursor will list models first and trust only a new, empty temporary folder for this check. Ask mode and sandbox stay on."
        }
        if p == "gemini" {
            alert.informativeText += " Gemini runs with no tools in a new, empty temporary folder, inside its macOS sandbox, with the separate HQ settings in ~/.gemini-threadflo-hq. A failed sign-in check means: sign in to Gemini with Google first."
        }
        if p == "local" {
            alert.informativeText = "Checks that Ollama answers on 127.0.0.1, that " + team.localModel + " is already pulled, and runs one synthetic question through Codex on that model, read only, in a new, empty temporary folder. Nothing is downloaded and nothing is sent to HQ. Free: it runs on this Mac."
        }
        if p == "cloud" {
            guard CloudKey.load("openrouter") != nil else { explain("Add a cloud model key first."); return }
            alert.informativeText = "Sends one synthetic arithmetic question to OpenRouter (" + team.openrouterModel + ") through Codex, read only, in a new, empty temporary folder, with the key from the keychain. No project code is sent and nothing is sent to HQ. Up to two minutes. It uses one request of the free tier. Free tiers may log prompts."
        }
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:"Run check")
        guard alert.runModal() == .alertSecondButtonReturn else {return}
        let id = UUID().uuidString.lowercased()
        activeCheck = (p,id)
        verificationStatus.title = "Checking " + name + "…"
        send(["verify":p,"id":id])
    }
    // Saved by Node only while HQ jobs are paused and no job is held or waiting for approval.
    @objc func chooseBuilders(_ sender:NSMenuItem){
        guard let builders = sender.representedObject as? [String] else { return }
        sendTeam(builders, team.planner, team.openModel, team.localModel, team.openrouterModel)
    }
    @objc func choosePlanner(_ sender:NSMenuItem){
        guard let planner = sender.representedObject as? String else { return }
        sendTeam(team.builders, planner, team.openModel, team.localModel, team.openrouterModel)
    }
    // Node refuses Local until Verify Local passed for this model, and a cloud service until
    // Verify Cloud passed for that service and model.
    @objc func chooseOpenModel(_ sender:NSMenuItem){
        guard let value = sender.representedObject as? String, openChoices.contains(where:{ $0.value == value }) else { return }
        if CloudKey.known(value) {
            guard CloudKey.load(value) != nil else { explain("Add a cloud model key first."); return }
            let alert = NSAlert()
            alert.messageText = "Send simple tasks to OpenRouter?"
            alert.informativeText = "Simple tasks are sent to OpenRouter (" + team.openrouterModel + "). Free tiers may log prompts. That means the task text and the files a simple task reads leave this Mac. Hard tasks, and anything about money, stock, tax, sign-in, the database or settings, stay with your subscriptions, which also review everything the open model writes. Every plan names the service, and a founder approves it in HQ and on this Mac before it runs."
            alert.addButton(withTitle:"Cancel")
            alert.addButton(withTitle:"Use OpenRouter")
            NSApp.activate(ignoringOtherApps:true)
            guard alert.runModal() == .alertSecondButtonReturn else { return }
        }
        sendTeam(team.builders, team.planner, value, team.localModel, team.openrouterModel)
    }
    @objc func chooseLocalModel(){
        let alert = NSAlert()
        alert.messageText = "Local model for simple tasks"
        alert.informativeText = "An Ollama model tag already pulled on this Mac, such as qwen2.5-coder:32b. Lowercase letters, digits, dots, dashes, underscores and colons only. Run Verify Local on Mac after changing it."
        let field = NSTextField(frame:NSRect(x:0, y:0, width:280, height:24))
        field.stringValue = team.localModel
        alert.accessoryView = field
        alert.addButton(withTitle:"Save")
        alert.addButton(withTitle:"Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        let tag = field.stringValue.trimmingCharacters(in:.whitespaces)
        guard tag.range(of:localModelPattern, options:.regularExpression) != nil, !tag.contains("..") else {
            explain("Use a plain model tag such as qwen2.5-coder:32b."); return
        }
        // A new model starts switched off. Verify Local on Mac checks the new one.
        sendTeam(team.builders, team.planner, tag != team.localModel && team.openModel == "local" ? "off" : team.openModel, tag, team.openrouterModel)
    }
    @objc func chooseCloudModel(){
        let alert = NSAlert()
        alert.messageText = "OpenRouter model for simple tasks"
        alert.informativeText = "An OpenRouter model id, such as qwen/qwen3-coder:free. Choose one that ends in :free to stay on the free tier, and that supports tool calling. Lowercase letters, digits, dots, dashes, underscores, one slash and colons only. Run Verify Cloud on Mac after changing it."
        let field = NSTextField(frame:NSRect(x:0, y:0, width:320, height:24))
        field.stringValue = team.openrouterModel
        alert.accessoryView = field
        alert.addButton(withTitle:"Save")
        alert.addButton(withTitle:"Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        let model = field.stringValue.trimmingCharacters(in:.whitespaces)
        guard model.utf8.count <= 96, model.range(of:openrouterModelPattern, options:.regularExpression) != nil,
              !model.contains(".."), !model.contains("//") else {
            explain("Use an OpenRouter model id such as qwen/qwen3-coder:free."); return
        }
        // A new model starts switched off. Verify Cloud on Mac checks the new one.
        sendTeam(team.builders, team.planner, model != team.openrouterModel && team.openModel == "openrouter" ? "off" : team.openModel, team.localModel, model)
    }
    // The key is typed into a secure field and goes straight to the keychain. It is never shown again,
    // written to a file or a default, or logged. Node is told only that a key exists.
    @objc func setCloudKey(){
        guard !objectiveBusy, activeCheck == nil, lease == nil else { explain("Finish or stop the current work first."); return }
        guard let service = cloudServices.first else { return }
        let alert = NSAlert()
        alert.messageText = CloudKey.load(service.id) == nil ? service.name + " key" : "Replace the " + service.name + " key?"
        alert.informativeText = "Create a key at " + service.keys + " and paste it here. A free account is enough; give the key a spending limit of 0 if the site offers one. The key is stored only in this Mac’s keychain. It is passed to one agent start at a time and never sent to HQ."
        let field = NSSecureTextField(frame:NSRect(x:0, y:0, width:360, height:24))
        field.placeholderString = "API key"
        alert.accessoryView = field
        alert.addButton(withTitle:"Save in keychain")
        alert.addButton(withTitle:"Cancel")
        NSApp.activate(ignoringOtherApps:true)
        alert.window.initialFirstResponder = field
        let answer = alert.runModal()
        let key = field.stringValue.trimmingCharacters(in:.whitespacesAndNewlines)
        field.stringValue = ""
        guard answer == .alertFirstButtonReturn else { return }
        guard CloudKey.valid(key) else { explain("That does not look like an API key. Nothing was saved."); return }
        guard CloudKey.save(service.id, key) else { explain("The key could not be stored in the keychain. Nothing was saved."); return }
        sendCloudKeys()
        explain("Key saved in the keychain. Run Verify Cloud on Mac, then choose Cloud (" + service.name + ") under Open model for simple tasks.")
    }
    @objc func forgetCloudKey(){
        guard !objectiveBusy, activeCheck == nil, lease == nil else { explain("Finish or stop the current work first."); return }
        guard let service = cloudServices.first, CloudKey.load(service.id) != nil else { explain("No cloud model key is stored."); return }
        let alert = NSAlert()
        alert.messageText = "Forget the " + service.name + " key?"
        alert.informativeText = "Removes the key from this Mac’s keychain. While Cloud (" + service.name + ") is chosen for simple tasks, this Mac stops claiming HQ jobs until a key is added or the open model is switched off. Also delete the key at " + service.keys + "."
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:"Forget")
        guard alert.runModal() == .alertSecondButtonReturn else { return }
        CloudKey.clear(service.id)
        sendCloudKeys()
    }
    // Which services have a key: true or false for each. Never the key.
    func sendCloudKeys(){
        var present = [String:Bool]()
        for service in cloudServices { present[service.id] = CloudKey.load(service.id) != nil }
        send(["cloudKeys":present])
        showTeam()
    }
    func sendTeam(_ builders:[String], _ planner:String, _ openModel:String, _ localModel:String, _ openrouterModel:String){
        guard !objectiveBusy, activeCheck == nil, lease == nil else { explain("Finish or stop the current work first."); return }
        guard child != nil, !accepting, state.title == idleState else {
            explain("Choose Pause HQ jobs, then wait for " + idleState + ".");return
        }
        send(["hqTeam":["builders":builders,"planner":planner,"openModel":openModel,"localModel":localModel,"openrouterModel":openrouterModel] as [String:Any]])
    }
    func showTeam(){
        for entry in teamItems {
            if let builders = entry.representedObject as? [String] { entry.state = builders == team.builders ? .on : .off }
            else if let planner = entry.representedObject as? String { entry.state = planner == team.planner ? .on : .off }
        }
        for entry in openItems { entry.state = (entry.representedObject as? String) == team.openModel ? .on : .off }
        localModelItem?.title = "Local model: " + team.localModel + "…"
        cloudModelItem?.title = "OpenRouter model: " + team.openrouterModel + "…"
        let stored = CloudKey.load("openrouter") != nil
        cloudKeyItem?.title = stored ? "Cloud model key… (stored)" : "Cloud model key…"
        forgetKeyItem?.isEnabled = stored
    }
    // Rebuilt from each state message. Disabled lines: they only inform.
    func showUsage(_ lines:[String]){
        for entry in usageItems { menu.removeItem(entry) }
        usageItems.removeAll()
        var at = menu.index(of:verificationStatus) + 1
        for line in lines.prefix(4) {
            let entry = NSMenuItem(title:line, action:nil, keyEquivalent:"")
            entry.isEnabled = false
            menu.insertItem(entry, at:at)
            usageItems.append(entry)
            at += 1
        }
    }
    @objc func disconnect(){
        guard !objectiveBusy, lease == nil else { explain("Finish or stop the current work first."); return }
        let alert=NSAlert()
        alert.messageText = "Forget this Mac’s enrolment?"
        alert.informativeText = "Removes this Mac’s HQ key from the keychain and stops taking HQ jobs. Also revoke this Mac in HQ. Your session folders and CLI logins are kept."
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:"Forget")
        guard alert.runModal() == .alertSecondButtonReturn else{return}
        Keychain.clear()
        device = nil
        token = nil
        accepting = false
        check()
    }
    // Tell the worker the one thing it takes from this menu: whether to take HQ jobs.
    @objc func check(){
        if objectiveBusy { return }
        defaults.set(accepting,forKey:"acceptHQJobs")
        refreshEnrolment()
        if child == nil {launch();return}
        send(["accepting":accepting,"enrolled":device != nil && baseURL != nil])
    }
    func launch(){
        do {
            let config = try JSONSerialization.jsonObject(with:Data(contentsOf:root.appendingPathComponent("config.json"))) as! [String:String]
            loadBase()
            let process = Process(), read = Pipe(), write = Pipe()
            process.executableURL = URL(fileURLWithPath:config["node"]!)
            process.currentDirectoryURL = URL(fileURLWithPath:config["repo"]!)
            process.arguments = [Bundle.main.url(forResource:"service",withExtension:"mjs")!.path]
            process.environment = ["PATH":config["path"]!, "HOME":NSHomeDirectory(), "USER":NSUserName(), "LANG":"en_US.UTF-8", "TMPDIR":NSTemporaryDirectory(), "HQ_BRANCH":config["branch"]!]
            process.standardOutput = read
            process.standardInput = write
            process.standardError = FileHandle.nullDevice
            read.fileHandleForReading.readabilityHandler = { [weak self] handle in
                let d = handle.availableData
                if d.isEmpty { handle.readabilityHandler=nil;return }
                DispatchQueue.main.async { self?.receive(d) }
            }
            process.terminationHandler = { [weak self] _ in
                DispatchQueue.main.async {
                    self?.lease=nil
                    if self?.confirmID != nil { self?.confirmID=nil; NSApp.abortModal() }
                    if self?.loopGrant != nil {
                        DispatchQueue.main.async { [weak self] in self?.showLoop("Worker interrupted. Check saved work before another approval.") }
                    }
                    self?.loopGrant=nil
                    self?.loopPaths.removeAll()
                    self?.objectiveBusy=false
                    self?.objectiveJobs.removeAll()
                    self?.objectiveToken=nil
                    self?.activeCheck=nil
                    self?.child=nil
                    self?.input=nil
                    self?.state.title="Worker stopped · check Node and repo"
                    self?.item.button?.title="HQ !"
                    DispatchQueue.main.asyncAfter(deadline:.now()+60) { if self?.child == nil {self?.launch()} }
                }
            }
            try process.run()
            buffer.removeAll()
            input=write
            child=process
            check()
            sendCloudKeys()
        }catch{state.title="Cannot launch · check installation"}
    }
    func send(_ message:[String:Any]){
        guard let data = try? JSONSerialization.data(withJSONObject:message) else{return}
        try? input?.fileHandleForWriting.write(contentsOf:data+Data([10]))
    }
    func receive(_ chunk:Data){
        buffer.append(chunk)
        while let end=buffer.firstIndex(of:10){
            let line=buffer.prefix(upTo:end)
            buffer.removeSubrange(buffer.startIndex...end)
            guard let msg=(try? JSONSerialization.jsonObject(with:line)) as? [String:Any] else{continue}
            if let request=msg["confirm"] as? [String:Any] {
                // Outside this main-queue block, so the queue keeps draining while the dialog is open.
                perform(#selector(confirmHQ(_:)), with:request as NSDictionary, afterDelay:0, inModes:[.common])
                continue
            }
            if let id=msg["confirmCancel"] as? Int {
                if confirmID == id { confirmID = nil; NSApp.abortModal() }
                continue
            }
            if let ask=msg["needKey"] as? [String:Any] {
                // The cloud model key for one agent start, from the keychain to Node, which puts it in that
                // child's environment and keeps nothing. Only while a check a person started here, or a run a
                // person confirmed here, is in progress. The reply is never logged.
                guard let id=ask["id"] as? Int else { continue }
                var reply:[String:Any]=["id":id]
                if let service=ask["backend"] as? String, objectiveBusy || activeCheck?.provider == "cloud",
                   let key=CloudKey.load(service) { reply["key"]=key }
                send(["keyReply":reply])
                continue
            }
            if let held=msg["lease"] {
                if let l=held as? [String:Any], let goal=l["goal"] as? String, UUID(uuidString:goal) != nil,
                   let fence=l["fence"] as? Int, fence > 0 { lease=(goal,fence) } else { lease=nil }
                continue
            }
            if let on=msg["smallJobs"] as? Bool { smallJobs=on; smallItem?.state = on ? .on : .off }
            // A small job started by itself: the menu is busy, so Stop works, until objectiveEnd.
            if msg["autoStarted"] as? Bool == true {
                objectiveBusy = true
                objectiveStatus.title = "HQ job · running a small job…"
                continue
            }
            if let progress=msg["jobState"] as? String {
                state.title=progress
                continue
            }
            if let notice=msg["notice"] as? [String:Any] {
                noticeTaps.show(notice)
                continue
            }
            if let note=msg["loopNotice"] as? String {
                DispatchQueue.main.async { [weak self] in self?.showLoop(note) }
                continue
            }
            if let a=msg["loopJob"] as? [String:Any] {
                guard objectiveBusy, let grant=loopGrant, grant == (a["grant"] as? String),
                      let token=a["token"] as? String, UUID(uuidString:token) != nil,
                      let job=a["job"] as? [String:String], let id=job["id"], UUID(uuidString:id) != nil,
                      let path=a["path"] as? String, let check=a["check"] as? String,
                      loopPaths.remove(path+" | "+check) != nil, let request=job["request"],
                      request.components(separatedBy:"\n").filter({$0.hasPrefix("Files:") || $0.hasPrefix("Checks:")}) == ["Files: "+path,"Checks: "+check]
                else { stopV5();continue }
                objectiveToken=token
                objectiveJobs=[id:job]
                continue
            }
            if let progress=msg["syncState"] as? String {
                if privateSync {
                    syncStatus.title=progress
                    if msg["notice"] as? Bool == true {NSApp.requestUserAttention(.informationalRequest);NSSound.beep()}
                }
                continue
            }
            if let offer = msg["reviewOffer"] as? [String:Any] {
                DispatchQueue.main.async { [weak self] in self?.confirmV5(offer,reviewOnly:true) }
                continue
            }
            if let offer = msg["objectiveOffer"] as? [String:Any] {
                DispatchQueue.main.async { [weak self] in self?.confirmV5(offer) }
                continue
            }
            if let progress = msg["objectiveState"] as? String {
                item.button?.title = "HQ 10.0"
                objectiveStatus.title = progress
                continue
            }
            if let message = msg["objectiveEnd"] as? String {
                item.button?.title = "HQ"
                objectiveBusy = false
                loopGrant=nil
                loopPaths.removeAll()
                objectiveToken = nil
                objectiveJobs.removeAll()
                objectiveStatus.title = "HQ 10.0 · " + String(message.prefix(72))
                objectiveStatus.toolTip = message
                if msg["loopFinished"] as? Bool == true {
                    DispatchQueue.main.async { [weak self] in self?.showLoop(message) }
                } else if msg["quiet"] as? Bool != true {
                    // From the run loop, not a main-queue block: replies keep flowing while the note is open.
                    perform(#selector(explainLater(_:)), with:("HQ 10.0 · " + message) as NSString, afterDelay:0, inModes:[.common])
                }
                continue
            }
            if msg["paused"] as? Bool == true { accepting = false; defaults.set(false,forKey:"acceptHQJobs"); acceptItem?.state = .off }
            if let t = msg["team"] as? [String:Any], let builders = t["builders"] as? [String], let planner = t["planner"] as? String {
                let model = t["localModel"] as? String ?? team.localModel
                let cloud = t["openrouterModel"] as? String ?? team.openrouterModel
                let open = t["openModel"] as? String ?? "off"
                team = (builders, planner, openChoices.contains(where:{ $0.value == open }) ? open : "off",
                        model.range(of:localModelPattern, options:.regularExpression) != nil ? model : team.localModel,
                        cloud.utf8.count <= 96 && cloud.range(of:openrouterModelPattern, options:.regularExpression) != nil ? cloud : team.openrouterModel)
                showTeam()
            }
            if let lines = msg["usage"] as? [String] { showUsage(lines) }
            if let note = msg["teamOutcome"] as? String {
                perform(#selector(explainLater(_:)), with:note as NSString, afterDelay:0, inModes:[.common])
                continue
            }
            if let results = msg["checks"] as? [String:Any] {
                for (key,entry) in verificationItems {
                    let row = results[key] as? [String:Any]
                    let status = row?["status"] as? String ?? "Untested"
                    entry.title = "Verify " + (labels[key] ?? key) + " · " + status
                    if let finished = row?["finished"] as? Double {
                        let date = Date(timeIntervalSince1970:finished/1000)
                        entry.toolTip = DateFormatter.localizedString(from:date,dateStyle:.medium,timeStyle:.short)
                    }
                }
            }
            if let result = msg["outcome"] as? String {
                activeCheck = nil
                verificationStatus.title = "Last check · " + result
                explain(result == "Passed" ? "Passed. The answer matched and the check is recorded on this Mac." : result)
            }
            if let step = msg["checking"] as? String {verificationStatus.title = step}
            if let s=msg["state"] as? String {
                state.title=s
                let base=msg["base"] as? String ?? ""
                build.title=base.isEmpty ? "Check installed branch" : "Commit "+base
                item.button?.title = s.hasPrefix("Enrol") || s.hasPrefix("HQ unreachable") || base.isEmpty ? "HQ !" : "HQ"
            }else if let n=msg["n"] as? Int, let route=msg["route"] as? String, let payload=msg["payload"] as? String {
                call(n,route,payload)
            }
        }
    }
}
@main
enum Entry {
    @MainActor static func main() {
        let app = NSApplication.shared
        let delegate = App()
        app.setActivationPolicy(.accessory)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
