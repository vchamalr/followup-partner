// Keeps the Apple Reminders list "Follow-ups" in step with Todoist's Follow-ups section, both ways (owner, 30 Nov 2026).
// Todoist is the main copy: titles and due dates flow to Reminders. Ticking a reminder (iPhone, Watch, Mac) closes the
// Todoist task. A reminder added in the list (Siri: "remind me to chase Kasun on Friday, Follow-ups list") becomes a
// Todoist task in Follow-ups, so the check-in call asks about it. Nothing in Todoist is ever deleted.
//   cw-followups-sync              one sync (launchd runs it every 5 minutes)
//   cw-followups-sync --dry-run    say what it would do, change nothing
//   cw-followups-sync --self-test  check the sync rules on made-up lists
//   cw-followups-sync --count      read Todoist only and say how many follow-ups there are
import Foundation
import EventKit

// ---------------------------------------------------------------- the rules (pure, so --self-test can check them)
struct TItem { let id: String; let title: String; let due: String }                 // due: "" | YYYY-MM-DD | YYYY-MM-DDTHH:MM
struct RItem { let id: String; let title: String; let due: String; let done: Bool }
struct Link: Codable, Equatable { var todoist: String; var reminder: String }
enum Action: Equatable {
  case createReminder(String)          // Todoist id
  case updateReminder(String, String)  // reminder id, Todoist id
  case completeReminder(String)        // reminder id
  case closeTask(String)               // Todoist id
  case createTask(String)              // reminder id
}
let maxCloses = 10 // a guard: more ticks than this in one run looks like a fault, not a morning's work

func plan(tasks: [TItem], reminders: [RItem], links: [Link]) -> (actions: [Action], keep: [Link]) {
  let task = Dictionary(uniqueKeysWithValues: tasks.map { ($0.id, $0) })
  let rem = Dictionary(uniqueKeysWithValues: reminders.map { ($0.id, $0) })
  var actions: [Action] = [], keep: [Link] = [], linkedTasks = Set<String>(), linkedRems = Set<String>(), closes = 0
  for l in links {
    linkedRems.insert(l.reminder)
    guard let t = task[l.todoist] else {                       // done or deleted in Todoist: tick it here too
      if let r = rem[l.reminder], !r.done { actions.append(.completeReminder(r.id)) }
      continue
    }
    linkedTasks.insert(t.id)
    guard let r = rem[l.reminder] else { actions.append(.createReminder(t.id)); continue }   // deleted here: Todoist keeps it
    if r.done {                                                // ticked here: close it in Todoist
      closes += 1
      if closes <= maxCloses { actions.append(.closeTask(t.id)) } else { keep.append(l) }
      continue
    }
    if r.title != t.title || r.due != t.due { actions.append(.updateReminder(r.id, t.id)) }
    keep.append(l)
  }
  for t in tasks where !linkedTasks.contains(t.id) { actions.append(.createReminder(t.id)) }
  for r in reminders where !r.done && !linkedRems.contains(r.id) { actions.append(.createTask(r.id)) }
  return (actions, keep)
}

func selfTest() {
  func check(_ ok: Bool, _ what: String) { if !ok { print("FAIL: " + what); exit(1) } }
  let t1 = TItem(id: "t1", title: "Chase Kasun", due: "2026-12-01"), t2 = TItem(id: "t2", title: "Chase the printer", due: "")
  var p = plan(tasks: [t1], reminders: [], links: [])
  check(p.actions == [.createReminder("t1")], "a new Todoist follow-up gets a reminder")
  p = plan(tasks: [t1], reminders: [RItem(id: "r1", title: "Chase Kasun", due: "2026-12-01", done: true)], links: [Link(todoist: "t1", reminder: "r1")])
  check(p.actions == [.closeTask("t1")] && p.keep.isEmpty, "ticking a reminder closes the Todoist task")
  p = plan(tasks: [], reminders: [RItem(id: "r1", title: "Chase Kasun", due: "2026-12-01", done: false)], links: [Link(todoist: "t1", reminder: "r1")])
  check(p.actions == [.completeReminder("r1")] && p.keep.isEmpty, "done in Todoist ticks the reminder")
  p = plan(tasks: [TItem(id: "t1", title: "Chase Kasun about the deposit", due: "2026-12-02")], reminders: [RItem(id: "r1", title: "Chase Kasun", due: "2026-12-01", done: false)], links: [Link(todoist: "t1", reminder: "r1")])
  check(p.actions == [.updateReminder("r1", "t1")] && p.keep.count == 1, "Todoist's title and date win")
  p = plan(tasks: [t2], reminders: [RItem(id: "r9", title: "Chase the florist", due: "", done: false), RItem(id: "r8", title: "Old", due: "", done: true)], links: [])
  check(p.actions == [.createReminder("t2"), .createTask("r9")], "a reminder added here goes to Todoist; a ticked stray does not")
  p = plan(tasks: [t1], reminders: [], links: [Link(todoist: "t1", reminder: "gone")])
  check(p.actions == [.createReminder("t1")] && p.keep.isEmpty, "a reminder deleted here comes back, since Todoist is the main copy")
  let many = (1...12).map { TItem(id: "t\($0)", title: "x", due: "") }
  p = plan(tasks: many, reminders: many.map { RItem(id: "r" + $0.id, title: "x", due: "", done: true) }, links: many.map { Link(todoist: $0.id, reminder: "r" + $0.id) })
  check(p.actions.count == maxCloses && p.keep.count == 2, "never more than \(maxCloses) closes in one run")
  print("reminders sync rules: 7 checks pass")
}

// ---------------------------------------------------------------- the edges: Todoist, Reminders, the state file
let home = FileManager.default.homeDirectoryForCurrentUser
let dir = home.appendingPathComponent("Library/Application Support/CW Follow-ups Sync")
let statePath = dir.appendingPathComponent("state.json")
let listName = "Follow-ups"
func say(_ s: String) { print(ISO8601DateFormatter().string(from: Date()) + " " + s) }
func fail(_ s: String) -> Never { say("stopped: " + s); exit(1) }

func readEnv() -> [String: String] {   // the Follow-up Partner's own settings: its Todoist key and Follow-ups section
  let path = home.appendingPathComponent("Claude Projects/followup-partner/.env")
  guard let text = try? String(contentsOf: path, encoding: .utf8) else { fail("cannot read the Follow-up Partner's .env") }
  var env: [String: String] = [:]
  for line in text.split(separator: "\n") where !line.hasPrefix("#") {
    let parts = line.split(separator: "=", maxSplits: 1).map(String.init)
    if parts.count == 2 { env[parts[0].trimmingCharacters(in: .whitespaces)] = parts[1].trimmingCharacters(in: CharacterSet(charactersIn: " \"'")) }
  }
  return env
}

func todoist(_ method: String, _ path: String, _ body: [String: Any]?, _ token: String) -> Any? {
  var req = URLRequest(url: URL(string: "https://api.todoist.com/api/v1" + path)!)
  req.httpMethod = method; req.timeoutInterval = 30
  req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
  if let body { req.setValue("application/json", forHTTPHeaderField: "Content-Type"); req.httpBody = try? JSONSerialization.data(withJSONObject: body) }
  var out: Any?, status = 0
  let done = DispatchSemaphore(value: 0)
  URLSession.shared.dataTask(with: req) { data, resp, _ in
    status = (resp as? HTTPURLResponse)?.statusCode ?? 0
    if let data, !data.isEmpty { out = try? JSONSerialization.jsonObject(with: data) }
    done.signal()
  }.resume()
  done.wait()
  if !(200..<300).contains(status) { fail("Todoist \(method) \(path) answered \(status)") }
  return out ?? [:]
}

func normDue(_ s: String?) -> String { guard let s, !s.isEmpty else { return "" }; return s.count > 10 ? String(s.prefix(16)) : String(s.prefix(10)) }
func comps(_ due: String) -> DateComponents? {
  guard !due.isEmpty else { return nil }
  let n = due.split(whereSeparator: { "-T:".contains($0) }).compactMap { Int($0) }
  guard n.count >= 3 else { return nil }
  var c = DateComponents(calendar: Calendar(identifier: .gregorian), year: n[0], month: n[1], day: n[2])
  if n.count >= 5 { c.hour = n[3]; c.minute = n[4] }
  return c
}
func dueString(_ c: DateComponents?) -> String {
  guard let c, let y = c.year, let m = c.month, let d = c.day else { return "" }
  let day = String(format: "%04d-%02d-%02d", y, m, d)
  if let h = c.hour, let mi = c.minute { return day + String(format: "T%02d:%02d", h, mi) }
  return day
}

// ---------------------------------------------------------------- one run
let args = CommandLine.arguments
if args.contains("--self-test") { selfTest(); exit(0) }
let dry = args.contains("--dry-run")
let env = readEnv()
guard let token = env["TODOIST_TOKEN"], let section = env["SECTION_ID"], let project = env["PROJECT_ID"] else { fail("the .env lacks TODOIST_TOKEN, SECTION_ID or PROJECT_ID") }

var tasks: [TItem] = [], cursor: String? = nil
repeat {
  let page = todoist("GET", "/tasks?section_id=\(section)&limit=200" + (cursor.map { "&cursor=\($0)" } ?? ""), nil, token) as? [String: Any] ?? [:]
  for t in page["results"] as? [[String: Any]] ?? [] {
    guard let id = t["id"] as? String, let content = t["content"] as? String else { continue }
    tasks.append(TItem(id: id, title: content, due: normDue((t["due"] as? [String: Any])?["date"] as? String)))
  }
  cursor = page["next_cursor"] as? String
} while cursor != nil

if args.contains("--count") { say("\(tasks.count) follow-ups in Todoist"); exit(0) }   // read-only check of the Todoist side
let store = EKEventStore()
let asked = DispatchSemaphore(value: 0); var granted = false
store.requestFullAccessToReminders { ok, _ in granted = ok; asked.signal() }
asked.wait()
if !granted { fail("no access to Reminders: allow CW Follow-ups Sync in System Settings, Privacy & Security, Reminders") }

var list = store.calendars(for: .reminder).first { $0.title == listName }
if list == nil {
  if dry { say("would create the Reminders list \(listName)") } else {
    let cal = EKCalendar(for: .reminder, eventStore: store); cal.title = listName
    guard let source = store.defaultCalendarForNewReminders()?.source else { fail("no Reminders account to put the list in") }
    cal.source = source
    do { try store.saveCalendar(cal, commit: true) } catch { fail("could not create the list: \(error.localizedDescription)") }
    list = cal; say("created the Reminders list \(listName)")
  }
}
var reminders: [EKReminder] = []
if let list {
  let got = DispatchSemaphore(value: 0)
  store.fetchReminders(matching: store.predicateForReminders(in: [list])) { r in reminders = r ?? []; got.signal() }
  got.wait()
}
let byId = Dictionary(uniqueKeysWithValues: reminders.map { ($0.calendarItemIdentifier, $0) })
let taskById = Dictionary(uniqueKeysWithValues: tasks.map { ($0.id, $0) })
let state = (try? JSONDecoder().decode([Link].self, from: Data(contentsOf: statePath))) ?? []
let items = reminders.map { RItem(id: $0.calendarItemIdentifier, title: $0.title ?? "", due: dueString($0.dueDateComponents), done: $0.isCompleted) }
var (actions, keep) = plan(tasks: tasks, reminders: items, links: state)
if actions.isEmpty { exit(0) }

func fill(_ r: EKReminder, _ t: TItem) {
  r.title = t.title; r.dueDateComponents = comps(t.due)
  r.notes = "https://app.todoist.com/app/task/\(t.id)"
}
for a in actions {
  switch a {
  case .createReminder(let tid):
    let t = taskById[tid]!
    say("reminder for \"\(t.title)\"")
    if dry { continue }
    let r = EKReminder(eventStore: store); r.calendar = list; fill(r, t)
    do { try store.save(r, commit: false); keep.append(Link(todoist: tid, reminder: r.calendarItemIdentifier)) } catch { say("could not add \"\(t.title)\": \(error.localizedDescription)") }
  case .updateReminder(let rid, let tid):
    let t = taskById[tid]!
    say("reminder now \"\(t.title)\" \(t.due)")
    if dry { continue }
    if let r = byId[rid] { fill(r, t); try? store.save(r, commit: false) }
  case .completeReminder(let rid):
    say("ticked in Reminders: \"\(byId[rid]?.title ?? rid)\" (done in Todoist)")
    if dry { continue }
    if let r = byId[rid] { r.isCompleted = true; try? store.save(r, commit: false) }
  case .closeTask(let tid):
    say("closed in Todoist: \"\(taskById[tid]?.title ?? tid)\" (ticked in Reminders)")
    if dry { continue }
    _ = todoist("POST", "/tasks/\(tid)/close", [:], token)
  case .createTask(let rid):
    guard let r = byId[rid] else { continue }
    say("Todoist task from Reminders: \"\(r.title ?? "")\"")
    if dry { continue }
    var body: [String: Any] = ["content": r.title ?? "Follow up", "project_id": project, "section_id": section]
    let due = dueString(r.dueDateComponents)
    if due.count == 10 { body["due_date"] = due } else if !due.isEmpty { body["due_string"] = due.replacingOccurrences(of: "T", with: " ") }
    if let made = todoist("POST", "/tasks", body, token) as? [String: Any], let id = made["id"] as? String {
      r.notes = "https://app.todoist.com/app/task/\(id)"; try? store.save(r, commit: false)
      keep.append(Link(todoist: id, reminder: rid))
    }
  }
}
if dry { exit(0) }
do { try store.commit() } catch { fail("Reminders did not save: \(error.localizedDescription)") }
try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
do { try JSONEncoder().encode(keep).write(to: statePath, options: .atomic) } catch { fail("could not write the state file") }
