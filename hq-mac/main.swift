import Cocoa
import WebKit

let site = URL(string: "https://threadflo-hq.advikharlalka.chatgpt.site/")!
let labels = ["claude":"Claude Code", "cursor":"Cursor", "codex":"Codex on Mac"]
let defaults = UserDefaults.standard
let root = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Threadflo HQ")

@MainActor
final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let menu = NSMenu()
    let state = NSMenuItem(title:"Starting…", action:nil, keyEquivalent:"")
    let build = NSMenuItem(title:"Checking checkout", action:nil, keyEquivalent:"")
    var verificationItems = [String:NSMenuItem]()
    var activeCheck: (provider:String, id:String)?
    let verificationStatus = NSMenuItem(title:"Verify agents · one check per day", action:nil, keyEquivalent:"")
    var choices = [String:NSMenuItem]()
    var batchItem: NSMenuItem?
    var loopGrant: String?
    var loopPaths = Set<String>()
    var objectiveBusy = false
    var objectiveToken: String?
    var objectiveJobs = [String:[String:String]]()
    var operationsOn = defaults.bool(forKey:"continuous7")
    var operationsOption: NSMenuItem?
    var syncOption:NSMenuItem?
    let syncStatus = NSMenuItem(title:"Private sync off",action:nil,keyEquivalent:"")
    var privateSync = defaults.bool(forKey:"privateSync6")
    let objectiveStatus = NSMenuItem(title:"HQ 9.0 · Ready to preview", action:nil, keyEquivalent:"")
    var batchSize = 0
    var useCursor = false
    var armToken: String?
    var rounds = 1
    var armItem: NSMenuItem?
    var handoffs = false
    var handoffOption: NSMenuItem?
    var enabled = Set(defaults.stringArray(forKey:"providers") ?? [])
    var child: Process?
    var input: Pipe?
    var buffer = Data()
    let window = NSWindow(contentRect:NSMakeRect(0,0,990,740),
                          styleMask:[.titled,.closable,.resizable,.miniaturizable], backing:.buffered, defer:false)
    let web:WKWebView = {
        let config = WKWebViewConfiguration()
        config.preferences.inactiveSchedulingPolicy = .none
        return WKWebView(frame:.zero,configuration:config)
    }()
    var lastReload = Date.distantPast

    func option(_ name:String, _ action:Selector) -> NSMenuItem {
        let line = NSMenuItem(title:name, action:action, keyEquivalent:"")
        line.target = self
        menu.addItem(line)
        return line
    }
    func applicationDidFinishLaunching(_ note: Notification) {
        if NSRunningApplication.runningApplications(withBundleIdentifier:"in.threadflo.hq.companion").count > 1 { NSApp.terminate(nil); return }
        // First launch after upgrading: never pick up old work during verification.
        if !defaults.bool(forKey:"plan800Installed") {
            enabled.removeAll()
            defaults.set([String](),forKey:"providers")
            defaults.set(true,forKey:"plan800Installed")
        }
        signal(SIGPIPE,SIG_IGN)
        item.button?.title = "HQ"
        item.menu = menu
        menu.autoenablesItems = false
        state.isEnabled = false
        build.isEnabled = false
        verificationStatus.isEnabled = false
        menu.addItem(state)
        menu.addItem(build)
        menu.addItem(.separator())
        objectiveStatus.isEnabled = false
        syncStatus.isEnabled = false
        syncStatus.title = privateSync ? "Connecting to private HQ…" : "Private sync off"
        menu.addItem(syncStatus)
        syncOption = option("Sync results and plan with HQ",#selector(toggleSync))
        syncOption?.state = privateSync ? .on : .off
        _ = option("Open Operations",#selector(openOperations))
        operationsOption = option("Continuous discovery",#selector(toggleOperations))
        operationsOption?.state = operationsOn ? .on : .off
        _ = option("Open Loops",#selector(openLoops))
        _ = option("Approve loop…",#selector(reviewLoop))
        _ = option("Review work queue…",#selector(reviewQueue))
        _ = option("Open release candidates",#selector(openCandidates))
        _ = option("Open planner in HQ",#selector(openPlanner))
        _ = option("Review selected plan…",#selector(reviewSelected))
        menu.addItem(.separator())
        menu.addItem(objectiveStatus)
        _ = option("Continue saved batch…", #selector(continueSaved))
        _ = option("Review saved patches only…", #selector(retrySaved))
        _ = option("Open latest saved-batch report", #selector(reportSaved))
        _ = option("Preview V5 drill…", #selector(drillV5))
        _ = option("Review V5 objective from clipboard…", #selector(pasteV5))
        _ = option("Open latest objective report", #selector(reportV5))
        _ = option("Copy latest V5 follow-up", #selector(followupV5))
        _ = option("Stop loop, batch or objective", #selector(stopV5))
        menu.addItem(.separator())
        for key in ["claude","cursor","codex"] {
            let entry = option(labels[key]!, #selector(toggle(_:)))
            entry.representedObject = key
            choices[key] = entry
        }
        menu.addItem(.separator())
        _ = option("Pause new sessions", #selector(pause))
        _ = option("Check connection", #selector(check))
        menu.addItem(.separator())
        batchItem = option("Allow one V4 batch…", #selector(armBatch))
        let templates4 = NSMenuItem(title:"Copy V4 request", action:nil, keyEquivalent:"")
        let menu4 = NSMenu()
        for name in ["Two-task drill","Sales latency","Investigate a goal"] {
            let item4 = NSMenuItem(title:name, action:#selector(copyBatch(_:)), keyEquivalent:"")
            item4.target = self
            menu4.addItem(item4)
        }
        templates4.submenu = menu4
        menu.addItem(templates4)
        _ = option("Stop V4 or V3 and pause", #selector(stopCycle))
        menu.addItem(.separator())
        armItem = option("Allow one V3 session…", #selector(armSession))
        let v3Templates = NSMenuItem(title:"Copy V3 request", action:nil, keyEquivalent:"")
        let v3Menu = NSMenu()
        for (name,line) in [("Receipt drill · Claude fixes, Codex reviews","receipt drill with codex"),("Claude builds, Codex reviews","review with codex"),("Codex builds, Claude reviews","review with claude"),("Review with Cursor","review with cursor")] {
            let entry = NSMenuItem(title:name, action:#selector(copyCycle(_:)), keyEquivalent:"")
            entry.target = self
            entry.representedObject = line
            v3Menu.addItem(entry)
        }
        v3Templates.submenu = v3Menu
        menu.addItem(v3Templates)

        menu.addItem(.separator())
        handoffOption = option("Allow V2 handoffs", #selector(toggleHandoffs))
        let templates = NSMenuItem(title:"Copy V2 request", action:nil, keyEquivalent:"")
        let choicesMenu = NSMenu()
        for (label,header) in [("Draft only","draft"),("Review with Cursor","review with cursor"),("Review with Claude Code","review with claude"),("Review with Codex","review with codex")] {
            let entry = NSMenuItem(title:label, action:#selector(copyRequest(_:)), keyEquivalent:"")
            entry.target = self
            entry.representedObject = header
            choicesMenu.addItem(entry)
        }
        templates.submenu = choicesMenu
        menu.addItem(templates)
        menu.addItem(.separator())
        menu.addItem(verificationStatus)
        for key in ["codex","cursor","claude"] {
            let entry = option("Verify " + (labels[key] ?? key), #selector(verifyAgent(_:)))
            entry.representedObject = key
            verificationItems[key] = entry
        }
        menu.addItem(.separator())
        _ = option("Open HQ / Sign in", #selector(show))
        _ = option("Show session folders", #selector(folders))
        _ = option("Disconnect and clear sign-in…", #selector(disconnect))
        _ = option("Quit until next login", #selector(quit))
        window.title = "Threadflo HQ · Sign in, then close this window"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentView = web
        window.center()
        web.navigationDelegate = self
        web.uiDelegate = self
        if !defaults.bool(forKey:"connectedBefore") { show() }
        else { load() }
        launch()
        NSWorkspace.shared.notificationCenter.addObserver(self, selector:#selector(wake(_:)), name:NSWorkspace.didWakeNotification, object:nil)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication) -> Bool { false }
    func applicationWillTerminate(_ note: Notification) {
        try? input?.fileHandleForWriting.close()
    }
    func load() {
        lastReload = Date()
        let url = !window.isVisible && defaults.bool(forKey:"connectedBefore") ? site.appendingPathComponent("favicon.svg") : site
        web.load(URLRequest(url:url))
    }
    func windowWillClose(_ notification: Notification) {
        DispatchQueue.main.async { if defaults.bool(forKey:"connectedBefore") { self.load() } }
    }
    @objc func show(){
        NSApp.activate(ignoringOtherApps:true)
        window.makeKeyAndOrderFront(nil)
        load()
    }
    @objc func folders(){ NSWorkspace.shared.open(FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Threadflo-HQ-sessions")) }
    @objc func wake(_ note:Notification){ if !window.isVisible { load() }; check() }
    @objc func quit(){ if objectiveBusy { explain("Finish or stop V5 before quitting."); return }; NSApp.terminate(nil) }
    @objc func pause(){ if objectiveBusy { stopV5();return }; armToken = nil; handoffs = false; enabled.removeAll();check() }
    @objc func stopCycle(){
        guard !objectiveBusy else { explain("Finish or stop the V5 objective first."); return }
        armToken = nil
        handoffs = false
        enabled.removeAll()
        defaults.set([String](),forKey:"providers")
        send(["enabled":[String](),"cancelV3":true])
        check()
    }
    func refreshArm(){
        let inBatch = armToken != nil && batchSize > 0
        batchItem?.state = inBatch ? .on : .off
        batchItem?.title = inBatch ? "V4 enabled · up to "+String(batchSize)+" tasks · pause" : "Allow one V4 batch…"
        armItem?.isEnabled = !inBatch
        batchItem?.isEnabled = armToken == nil || inBatch
        for entry in choices.values { entry.isEnabled = !inBatch }
        handoffOption?.isEnabled = !inBatch
        if armToken == nil { batchSize = 0 }
        armItem?.state = armToken == nil || inBatch ? .off : .on
        armItem?.title = armToken == nil || inBatch ? "Allow one V3 session…" : "V3 enabled · up to "+String(rounds)+" corrections · disarm"
    }
    @objc func retrySaved(){ promptSaved(false) }
    @objc func continueSaved(){ promptSaved(true) }
    func promptSaved(_ correction:Bool){
        guard !objectiveBusy, activeCheck == nil, child != nil, enabled.isEmpty, armToken == nil,
              state.title == "Connected · pickup paused" else {
            explain("Choose Pause new sessions and wait for Connected · pickup paused."); return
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
        objectiveStatus.title = "HQ 9.0 · Checking saved drafts…"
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
        guard !objectiveBusy, activeCheck == nil, enabled.isEmpty, armToken == nil else {explain("Pause pickup and finish current work first.");return}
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
    @objc func openPlanner(){
        if let u=URL(string:"#technology:agents",relativeTo:site){NSWorkspace.shared.open(u.absoluteURL)}
    }
    @objc func openLoops(){
        if let u=URL(string:"#loops",relativeTo:site){NSWorkspace.shared.open(u.absoluteURL)}
    }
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
    @objc func openOperations(){
        if let u=URL(string:"#operations",relativeTo:site){NSWorkspace.shared.open(u.absoluteURL)}
    }
    @objc func openCandidates(){
        NSWorkspace.shared.open(FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Threadflo-HQ-sessions"))
    }
    @objc func toggleOperations(){
        guard privateSync, !objectiveBusy, activeCheck == nil, enabled.isEmpty, armToken == nil else {explain("Enable private sync and pause pickup first.");return}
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
        guard operationsOn, privateSync, !objectiveBusy, activeCheck == nil, child != nil, enabled.isEmpty, armToken == nil, state.title == "Connected · pickup paused" else {explain("Enable private sync and Continuous discovery. Pause new sessions and wait until connected.");return}
        objectiveBusy=true
        objectiveStatus.title="HQ 9.0 · Preparing loop approval…"
        send(["loopPreview":true])
    }
    @objc func reviewQueue(){
        guard operationsOn, privateSync, !objectiveBusy, activeCheck == nil, child != nil, enabled.isEmpty, armToken == nil, state.title == "Connected · pickup paused" else {explain("Enable private sync and Continuous discovery. Pause new sessions and wait until connected.");return}
        objectiveBusy=true
        objectiveStatus.title="HQ 9.0 · Preparing queue preview…"
        send(["deskPreview":true])
    }
    @objc func reviewSelected(){
        guard privateSync, !objectiveBusy, activeCheck == nil, child != nil, enabled.isEmpty, armToken == nil, state.title == "Connected · pickup paused" else {explain("Enable private sync and pause new sessions before previewing a plan.");return}
        objectiveBusy=true
        objectiveStatus.title="HQ 9.0 · Checking the selected plan…"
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
        guard !objectiveBusy, activeCheck == nil, child != nil, enabled.isEmpty, armToken == nil,
              state.title == "Connected · pickup paused" else {
            explain("Finish active sessions and choose Pause new sessions. Wait for Connected · pickup paused.");return
        }
        guard text.utf16.count <= 9000 else {explain("Objective exceeds 9,000 characters.");return}
        objectiveBusy = true
        objectiveStatus.title = "HQ 9.0 · Checking scope and components…"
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
        alert.informativeText = reviewOnly ? "Up to \(count) reviewer starts. Reviewers receive the draft and may read the isolated checkout. Plan limits or paid usage may apply. Estimates do not confirm charges. No dollar cap. No builds, corrections, approvals or HQ changes. Verify the patch hashes below." : "Creates the listed HQ sessions in order. Claude Code and Codex can read committed files and build isolated drafts. Check the plan and account limits. Plan limits or paid usage may apply. Estimates do not confirm charges. No dollar cap. Independent tasks continue when a task needs attention. Limit 45 minutes. No merge or deployment."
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
        details.string = (reviewOnly || loop) ? summary : summary + "\n\nExact session requests\n\n" + jobs.compactMap { $0["request"] }.joined(separator:"\n\n")
        scroll.documentView = details
        details.sizeToFit()
        details.scrollRangeToVisible(NSRange(location:0,length:0))
        box.addSubview(scroll)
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
            objectiveStatus.title = correction ? "V5.1 · Continuing batch…" : "HQ 9.0 · Starting review only…"
            send(["reviewStart":token,"continuation":correction])
            return
        }
        objectiveToken = token
        for entry in jobs {
            if let id = entry["id"] {objectiveJobs[id] = entry}
        }
        objectiveStatus.title = "HQ 9.0 · Starting approved objective…"
        if desk {send(["deskStart":token,"repairs":extra.state == .on])} else {send(["objectiveStart":token,"repairs":extra.state == .on])}
    }
    @objc func stopV5(){
        if !objectiveBusy { return }
        objectiveStatus.title = "HQ 9.0 · Stopping…"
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
    @objc func armBatch(){
        guard !objectiveBusy else { explain("Finish or stop the V5 objective first."); return }
        if armToken != nil { pause(); return }
        guard activeCheck == nil else { return }
        let picker = NSPopUpButton(frame:NSMakeRect(0,34,356,28),pullsDown:false)
        picker.addItems(withTitles:["1 task · up to 7 CLI starts","2 tasks · up to 13 CLI starts","3 tasks · up to 19 CLI starts"])
        picker.selectItem(at:1)
        let cursor = NSButton(checkboxWithTitle:"Allow Cursor for static reviews",target:nil,action:nil)
        cursor.frame = NSMakeRect(0,0,356,28)
        let box = NSView(frame:NSMakeRect(0,0,356,66))
        box.addSubview(picker)
        box.addSubview(cursor)
        let dialog = NSAlert()
        dialog.messageText = "Allow one V4 batch?"
        dialog.informativeText = "Check the Claude queue first. This enables Claude Code and Codex for one V4 request or checkpoint. Up to two agents can run at once. Each task allows two corrections. Independent tasks continue if another needs attention. Optional investigation uses one extra start. Plan limits or paid usage may apply. Estimates do not confirm charges. No dollar cap. The batch stops after 45 minutes and needs your review."
        dialog.accessoryView = box
        dialog.addButton(withTitle:"Cancel")
        dialog.addButton(withTitle:"Allow one batch")
        if dialog.runModal() == .alertSecondButtonReturn {
            useCursor = cursor.state == .on
            batchSize = picker.indexOfSelectedItem + 1
            enabled = useCursor ? ["claude","codex","cursor"] : ["claude","codex"]
            handoffs = false
            armToken = UUID().uuidString
            check()
        }
    }
    @objc func copyBatch(_ sender:NSMenuItem){
        let request:String
        switch sender.title {
        case "Two-task drill":
            request = """
            HQ V4: batch
            Goal: Each task requires exactly one standalone named export function with no imports. Build and review only the function specified for the assigned file.
            Files: hq-checks/available-v4.mjs
            Checks: {"fn":"available","cases":[[[28,3],25],[[10,10],0],[[0,0],0]]}
            Return received minus credited in available(received, credited).
            ---
            Files: hq-checks/pending-v4.mjs
            Checks: {"fn":"pending","cases":[[[30,28],2],[[8,8],0],[[4,0],4]]}
            Return ordered minus received in pending(ordered, received).
            """
        case "Sales latency":
            request = """
            HQ V4: batch
            Goal: Reduce reviewed profile reads during liked product search without changing results, pagination, sorting or access.
            Files: lib/server/sales-catalogue.ts
            Checks: sales-liked
            Build a Set for non-null liked IDs and restrict branch profile reads and match filtering to those IDs. Preserve ordinary search and empty likes.
            """
        default:
            request = """
            HQ V4: investigate
            Goal: Replace this with the objective and acceptance criteria.
            Files: path/to/first.ts
            Checks: static
            ---
            Files: path/to/second.ts
            Checks: static
            """
        }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(request,forType:.string)
        explain("Copied. In HQ select Claude Code. Check the file scopes and task limit before starting once. The drill needs two tasks.")
    }
    @objc func armSession(){
        guard !objectiveBusy else { explain("Finish or stop the V5 objective first."); return }
        if armToken != nil {armToken = nil; check(); return}
        guard activeCheck == nil, enabled.count >= 2 else {explain("Enable your verified builder and reviewer first."); return}
        let choice = NSPopUpButton(frame:NSMakeRect(0,0,310,30),pullsDown:false)
        choice.addItems(withTitles:["1 correction · up to 4 CLI starts","2 corrections · up to 6 CLI starts","3 corrections · up to 8 CLI starts"])
        let message = NSAlert()
        message.messageText = "Allow one V3 session on this Mac?"
        message.informativeText = "Check your queue first. The next V3 request or pending checkpoint can use your enabled accounts and local code. Each start may use multiple requests and incur charges. There is no dollar cap. Session limit 45 minutes. Review the final patch yourself. Nothing merges automatically."
        message.accessoryView = choice
        message.addButton(withTitle:"Cancel")
        message.addButton(withTitle:"Allow one session")
        if message.runModal() == .alertSecondButtonReturn {
            rounds = choice.indexOfSelectedItem + 1
            armToken = UUID().uuidString
            check()
        }
    }
    @objc func copyCycle(_ sender:NSMenuItem){
        guard let header = sender.representedObject as? String else {return}
        let drill = header.hasPrefix("receipt drill")
        let clip = NSPasteboard.general
        clip.clearContents()
        clip.setString("HQ V3: " + header + (drill ? "" : "\nFiles: path/to/file.mjs\nChecks: static\nDescribe the change and acceptance checks here."),forType:.string)
        explain(drill ? "Choose Claude Code in Agent coordination. Paste this one line after allowing a V3 session. The built-in fixture deliberately fails on full receipts." : "Choose a different builder from the reviewer. Replace the paths and task. For behavior checks see the README. Allow one V3 session before starting.")
    }
    @objc func copyRequest(_ sender:NSMenuItem) {
        guard let header = sender.representedObject as? String else {return}
        let clip = NSPasteboard.general
        clip.clearContents()
        clip.setString("HQ V2: " + header + "\n",forType:.string)
        explain("Paste the header into your HQ component. Add your task below it. Choose Codex or Claude Code as the builder. Only this Mac can perform the handoff.")
    }
    @objc func toggleHandoffs(){
        guard !objectiveBusy else { explain("Finish or stop the V5 objective first."); return }
        if handoffs { handoffs = false; check(); return }
        guard activeCheck == nil else {return}
        let alert = NSAlert()
        alert.messageText = "Allow linked V2 requests until pause or quit?"
        alert.informativeText = "Only requests with a V2 header can run a builder and one independent reviewer. Both must be enabled and verified. Each can use your allowance. Patches stay on this Mac. A reviewer can read the draft and committed source. Check pending requests and billing before enabling."
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:"Allow handoffs")
        if alert.runModal() == .alertSecondButtonReturn {handoffs = true;check()}
    }
    func explain(_ text:String){
        let message = NSAlert()
        message.messageText = text
        message.addButton(withTitle:"OK")
        message.runModal()
    }
    @objc func verifyAgent(_ sender:NSMenuItem){
        guard !objectiveBusy else { return }
        guard let p = sender.representedObject as? String, let name = labels[p], activeCheck == nil else {return}
        guard child != nil, enabled.isEmpty, state.title == "Connected · pickup paused" else {
            explain("Choose Pause new sessions, then wait for Connected · pickup paused.");return
        }
        let alert = NSAlert()
        alert.messageText = "Verify " + name + " with one synthetic task?"
        alert.informativeText = "Creates one HQ session under Agent coordination. One local CLI run, up to two minutes. This can use your allowance or incur charges. Confirm your account and disable paid overages first. No code changes or automatic retries."
        if p == "cursor" {
            alert.informativeText += " Cursor will list models first and trust only a new, empty temporary folder for this check. Ask mode and sandbox stay on."
        }
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:"Run check")
        guard alert.runModal() == .alertSecondButtonReturn else {return}
        let id = UUID().uuidString.lowercased()
        activeCheck = (p,id)
        verificationStatus.title = "Checking " + name + "…"
        send(["verify":p,"id":id])
    }
    @objc func toggle(_ sender:NSMenuItem){
        guard !objectiveBusy else { return }
        guard activeCheck == nil else {return}
        guard let p = sender.representedObject as? String else { return }
        if enabled.contains(p) { enabled.remove(p) }
        else {
            let alert = NSAlert()
            alert.messageText = "Enable \(labels[p]!) on this Mac?"
            alert.informativeText = "Queued and future HQ requests for this agent can start automatically using your CLI and its allowance. The provider receives the brief and can read a local copy of committed code. Disable it here to pause new jobs."
            alert.addButton(withTitle:"Enable")
            alert.addButton(withTitle:"Cancel")
            guard alert.runModal() == .alertFirstButtonReturn else {return}
            enabled.insert(p)
        }
        check()
    }
    @objc func disconnect(){
        guard !objectiveBusy else { explain("Finish or stop the V5 objective first."); return }
        let alert=NSAlert()
        alert.messageText = "Clear this app’s HQ session?"
        alert.informativeText = "Pause new work and finish any active job first. Closing the service can interrupt a job. Your session folders and CLI logins are kept."
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:"Disconnect")
        guard alert.runModal() == .alertSecondButtonReturn else{return}
        pause()
        defaults.removeObject(forKey:"connectedBefore")
        web.stopLoading()
        web.loadHTMLString("",baseURL:nil)
        defaults.set(false,forKey:"privateSync6")
        privateSync = false
        WKWebsiteDataStore.default().removeData(ofTypes:WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince:.distantPast) { NSApp.terminate(nil) }
    }
    @objc func check(){
        if objectiveBusy { return }
        refreshArm()
        handoffOption?.state = handoffs ? .on : .off
        defaults.set(batchSize > 0 ? [String]() : Array(enabled),forKey:"providers")
        for (p,entry) in choices {
            entry.state = enabled.contains(p) ? .on : .off
            entry.title = labels[p]! + (enabled.contains(p) ? " · checking" : " · off")
        }
        if child == nil {launch();return}
        var update: [String:Any] = ["enabled":Array(enabled),"handoffs":handoffs,"privateSync":privateSync,"operations":operationsOn]
        if let token = armToken {
            update["v3"] = ["token":token,"limit":batchSize > 0 ? 2 : rounds,"batch":batchSize > 0,"tasks":batchSize,"cursor":useCursor] as [String:Any]
        }
        send(update)
    }
    func launch(){
        do {
            let config = try JSONSerialization.jsonObject(with:Data(contentsOf:root.appendingPathComponent("config.json"))) as! [String:String]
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
                    if (self?.batchSize ?? 0) > 0 { self?.enabled.removeAll() }
                    if self?.loopGrant != nil {
                        DispatchQueue.main.async { [weak self] in self?.showLoop("Worker interrupted. Check saved work before another approval.") }
                    }
                    self?.loopGrant=nil
                    self?.loopPaths.removeAll()
                    self?.objectiveBusy=false
                    self?.objectiveJobs.removeAll()
                    self?.objectiveToken=nil
                    self?.armToken=nil
                    self?.refreshArm()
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
                item.button?.title = "HQ 9.0"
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
                objectiveStatus.title = "HQ 9.0 · " + String(message.prefix(72))
                objectiveStatus.toolTip = message
                if msg["loopFinished"] as? Bool == true {
                    DispatchQueue.main.async { [weak self] in self?.showLoop(message) }
                } else { DispatchQueue.main.async { [weak self] in self?.explain("HQ 9.0 · " + message) } }
                continue
            }
            if msg["paused"] as? Bool == true { enabled.removeAll(); defaults.set([String](),forKey:"providers") }
            if msg["disarmed"] as? Bool == true { armToken = nil; check() }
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
                explain(result == "Passed" ? "Passed. The answer matched and HQ confirmed the saved review." : result)
            }
            if let step = msg["checking"] as? String {verificationStatus.title = step}
            if let s=msg["state"] as? String {
                state.title=s
                let base=msg["base"] as? String ?? ""
                build.title=base.isEmpty ? "Check installed branch" : "Commit "+base
                item.button?.title = s.hasPrefix("Sign") || s.hasPrefix("Disconnected") || base.isEmpty ? "HQ !" : "HQ"
                let ready=msg["ready"] as? [String:String] ?? [:]
                for (key,entry) in choices {
                    entry.title=labels[key]! + " · " + (enabled.contains(key) ? (ready[key] ?? "checking") : "off")
                }
            }else if let n=msg["n"] as? Int, let body=msg["body"] as? [String:Any] {
                call(n,body)
            }
        }
    }
    func call(_ n:Int,_ body:[String:Any]){
        guard let op=body["op"] as? String, ["pickup","claim","progress","brief","records","ratings","macNext","macSelected","macPlan","macSync","macRead","macPRs","mac7State","mac7Poll","mac7Publish","mac7Step","mac7LoopRead","mac7LoopStep"].contains(op) else{send(["n":n,"status":403]);return}
        if op.hasPrefix("mac7") && !operationsOn {send(["n":n,"status":403]);return}
        if op.hasPrefix("mac") && !privateSync {send(["n":n,"status":403]);return}
        let requestID = body["id"] as? String ?? ""
        let allowed = objectiveJobs[requestID]
        let isObjective = objectiveBusy && objectiveToken != nil && (body["objectiveToken"] as? String) == objectiveToken && allowed != nil && (body["provider"] as? String) == "claude"
        if op == "ratings" && !objectiveBusy {send(["n":n,"status":403]);return}
        if op == "records" && body["objectiveCheck"] as? Bool == true {
            guard objectiveBusy, let key = body["component"] as? String, !key.isEmpty, key.count <= 100 else {send(["n":n,"status":403]);return}
        } else if op == "records", body["dependency"] as? Bool == true {
            guard let key = body["component"] as? String, !key.isEmpty, key.count <= 100,
                  let session = body["checkId"] as? String, UUID(uuidString:session) != nil
            else {send(["n":n,"status":403]);return}
        } else if op == "brief" && isObjective {
            guard let allowed = allowed, (body["component"] as? String) == allowed["component"],
                  (body["request"] as? String) == allowed["request"] else {send(["n":n,"status":403]);return}
        } else if op == "brief" || op == "records" {
            guard body["component"] as? String == "technology:agents" else {send(["n":n,"status":403]);return}
        }
        if op == "brief" && !isObjective {
            guard let v = activeCheck, enabled.isEmpty, body["provider"] as? String == v.provider,
                  body["id"] as? String == v.id, body["request"] as? String == "HQ V1 · Mac verification only. If claimed elsewhere, report blocked. Do not inspect files, run commands or start any other work."
                  else {send(["n":n,"status":403]);return}
        }
        if op=="claim", !isObjective, let p=body["provider"] as? String, !enabled.contains(p),
           body["recoverCheck"] as? Bool != true, !(activeCheck?.provider == p && activeCheck?.id == (body["id"] as? String)) {send(["n":n,"status":409]);return}
        guard web.url?.scheme=="https",web.url?.host==site.host,!web.isLoading else {
            if !window.isVisible && Date().timeIntervalSince(lastReload)>60 {load()}
            send(["n":n,"status":401]);return
        }
        // No message handlers from web content, no cookie export, no local network listener.
        web.callAsyncJavaScript("""
          if(location.origin !== "https://threadflo-hq.advikharlalka.chatgpt.site")return {status:401};
          const {objectiveToken,objectiveCheck,...request}=payload;
          const r=await fetch('/api/work',{method:'POST',credentials:'same-origin',mode:'same-origin',
             redirect:'manual',cache:'no-store',headers:{'Content-Type':'application/json'},
             body:JSON.stringify(request),signal:AbortSignal.timeout(18000)});
          if(r.type==='opaqueredirect'||!r.headers.get('content-type')?.includes('application/json'))return {status:401};
          const data=await r.json();
          if(payload.op==='records'&&r.ok&&objectiveCheck){
            return {status:r.status,data:{sessions:data.sessions.map(({state,phase})=>({state,phase}))}};
          }
          if(payload.op==='records'&&r.ok){
            const sessions=data.sessions.filter(s=>s.id===payload.checkId).map(({id,state,agent,phase,provider,result,request})=>({id,state,agent,phase,provider,result,request}));
            return {status:r.status,data:{sessions}};
          }
          return {status:r.status,data};
          """,arguments:["payload":body],in:nil,in:.defaultClient) { [weak self] result in
            guard let self=self else{return}
            var reply:[String:Any]=["status":503]
            if case .success(let value)=result, let data=value as? [String:Any] {
                reply=data
                if (data["status"] as? Int)==200 {defaults.set(true,forKey:"connectedBefore")}
            } else if !self.window.isVisible && Date().timeIntervalSince(self.lastReload)>60 {self.load()}
            reply["n"]=n
            self.send(reply)
        }
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {
        if webView.url?.host==site.host && child != nil {check()}
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView){load()}
    func webView(_ webView:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,for navigationAction:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView? {
        if navigationAction.targetFrame==nil, navigationAction.request.url?.scheme=="https"{webView.load(navigationAction.request)}
        return nil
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
