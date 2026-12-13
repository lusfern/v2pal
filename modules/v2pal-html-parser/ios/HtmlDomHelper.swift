import Foundation
import libxml2

final class LibxmlDocument {
  let doc: htmlDocPtr

  init?(html: String) {
    guard let data = html.data(using: .utf8), !data.isEmpty else {
      return nil
    }
    let options = Int32(
      HTML_PARSE_RECOVER.rawValue
        | HTML_PARSE_NOERROR.rawValue
        | HTML_PARSE_NOWARNING.rawValue
        | HTML_PARSE_NONET.rawValue
        | HTML_PARSE_COMPACT.rawValue
    )
    let parsed: htmlDocPtr? = data.withUnsafeBytes { rawBuffer in
      guard let base = rawBuffer.bindMemory(to: CChar.self).baseAddress else { return nil }
      return htmlReadMemory(base, Int32(data.count), nil, "UTF-8", options)
    }
    guard let validDoc = parsed else {
      return nil
    }
    self.doc = validDoc
  }

  deinit {
    xmlFreeDoc(doc)
  }

  var rootElement: xmlNodePtr? {
    xmlDocGetRootElement(doc)
  }
}

enum HtmlDom {
  @inline(__always)
  static func isElement(_ node: xmlNodePtr) -> Bool {
    node.pointee.type == XML_ELEMENT_NODE
  }

  @inline(__always)
  static func tagName(_ node: xmlNodePtr) -> String? {
    guard isElement(node), let namePtr = node.pointee.name else { return nil }
    return String(cString: namePtr).lowercased()
  }

  @inline(__always)
  static func hasTag(_ node: xmlNodePtr, _ expectedLower: String) -> Bool {
    guard isElement(node), let namePtr = node.pointee.name else { return false }
    return expectedLower.withCString { expPtr in
      strcasecmp(UnsafePointer<CChar>(OpaquePointer(namePtr)), expPtr) == 0
    }
  }

  static func attr(_ node: xmlNodePtr, _ name: String) -> String? {
    guard isElement(node) else { return nil }
    let raw: UnsafeMutablePointer<xmlChar>? = name.withCString { cName in
      cName.withMemoryRebound(to: xmlChar.self, capacity: name.utf8.count + 1) { xmlName in
        xmlGetProp(node, xmlName)
      }
    }
    guard let raw else { return nil }
    defer { xmlFree(raw) }
    return String(cString: raw)
  }

  static func classTokens(_ node: xmlNodePtr) -> [Substring] {
    guard let cls = attr(node, "class"), !cls.isEmpty else { return [] }
    return cls.split(whereSeparator: { $0.isWhitespace })
  }

  static func hasClass(_ node: xmlNodePtr, _ target: String) -> Bool {
    guard let cls = attr(node, "class"), !cls.isEmpty else { return false }
    return cls.split(whereSeparator: { $0.isWhitespace }).contains {
      $0.caseInsensitiveCompare(target) == .orderedSame
    }
  }

  static func hasClassToken(_ classAttr: String?, _ target: String) -> Bool {
    guard let classAttr, !classAttr.isEmpty else { return false }
    return classAttr.split(whereSeparator: { $0.isWhitespace }).contains {
      $0.caseInsensitiveCompare(target) == .orderedSame
    }
  }

  static func findFirst(_ root: xmlNodePtr, where predicate: (xmlNodePtr) -> Bool) -> xmlNodePtr? {
    var stack: [xmlNodePtr] = []
    if var child = root.pointee.children {
      var children: [xmlNodePtr] = []
      while true {
        children.append(child)
        guard let next = child.pointee.next else { break }
        child = next
      }
      stack.append(contentsOf: children.reversed())
    }
    while let node = stack.popLast() {
      if isElement(node), predicate(node) {
        return node
      }
      if var child = node.pointee.children {
        var children: [xmlNodePtr] = []
        while true {
          children.append(child)
          guard let next = child.pointee.next else { break }
          child = next
        }
        stack.append(contentsOf: children.reversed())
      }
    }
    return nil
  }

  static func findAll(_ root: xmlNodePtr, where predicate: (xmlNodePtr) -> Bool) -> [xmlNodePtr] {
    var results: [xmlNodePtr] = []
    var stack: [xmlNodePtr] = []
    if var child = root.pointee.children {
      var children: [xmlNodePtr] = []
      while true {
        children.append(child)
        guard let next = child.pointee.next else { break }
        child = next
      }
      stack.append(contentsOf: children.reversed())
    }
    while let node = stack.popLast() {
      if isElement(node), predicate(node) {
        results.append(node)
      }
      if var child = node.pointee.children {
        var children: [xmlNodePtr] = []
        while true {
          children.append(child)
          guard let next = child.pointee.next else { break }
          child = next
        }
        stack.append(contentsOf: children.reversed())
      }
    }
    return results
  }

  static func innerHtml(_ doc: htmlDocPtr, _ node: xmlNodePtr) -> String {
    guard let buffer = xmlBufferCreate(),
          let outBuf = xmlOutputBufferCreateBuffer(buffer, nil) else { return "" }
    defer { xmlBufferFree(buffer) }

    var child = node.pointee.children
    while let current = child {
      htmlNodeDumpFormatOutput(outBuf, doc, current, "UTF-8", 0)
      child = current.pointee.next
    }
    xmlOutputBufferFlush(outBuf)
    xmlOutputBufferClose(outBuf)

    guard let content = xmlBufferContent(buffer) else { return "" }
    let raw = String(cString: content)
    return raw.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  static func outerHtml(_ doc: htmlDocPtr, _ node: xmlNodePtr) -> String {
    guard let buffer = xmlBufferCreate(),
          let outBuf = xmlOutputBufferCreateBuffer(buffer, nil) else { return "" }
    defer { xmlBufferFree(buffer) }

    htmlNodeDumpFormatOutput(outBuf, doc, node, "UTF-8", 0)
    xmlOutputBufferFlush(outBuf)
    xmlOutputBufferClose(outBuf)

    guard let content = xmlBufferContent(buffer) else { return "" }
    return String(cString: content)
  }

  static func plainText(_ node: xmlNodePtr) -> String {
    var out = ""
    appendPlainText(fromChildrenOf: node, into: &out)
    return normalizePlainText(out)
  }

  static func plainText(ofNodeList nodes: [xmlNodePtr]) -> String {
    var out = ""
    for node in nodes {
      appendPlainTextNode(node, into: &out)
    }
    return normalizePlainText(out)
  }

  private static func appendPlainText(fromChildrenOf node: xmlNodePtr, into out: inout String) {
    var child = node.pointee.children
    while let current = child {
      appendPlainTextNode(current, into: &out)
      child = current.pointee.next
    }
  }

  private static func appendPlainTextNode(_ node: xmlNodePtr, into out: inout String) {
    let type = node.pointee.type
    if type == XML_TEXT_NODE || type == XML_CDATA_SECTION_NODE {
      if let contentPtr = node.pointee.content {
        let text = String(cString: contentPtr)
        if text.contains("\u{00A0}") {
          out.append(text.replacingOccurrences(of: "\u{00A0}", with: " "))
        } else {
          out.append(text)
        }
      }
      return
    }
    if type != XML_ELEMENT_NODE {
      return
    }
    if hasTag(node, "br") {
      out.append("\n")
      return
    }
    appendPlainText(fromChildrenOf: node, into: &out)
    if hasTag(node, "p") {
      out.append("\n")
    }
  }

  static func normalizePlainText(_ raw: String) -> String {
    var collapsed = raw
    while collapsed.contains("\n\n\n") {
      collapsed = collapsed.replacingOccurrences(of: "\n\n\n", with: "\n\n")
    }
    return collapsed.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

enum V2exHtmlUtils {
  private static let blockedRegex = try! NSRegularExpression(pattern: "\\bblocked\\s*=\\s*\\[([^\\]]*)\\]")
  private static let ignoredRegex = try! NSRegularExpression(pattern: "\\bignored_topics\\s*=\\s*\\[([^\\]]*)\\]")
  private static let onceFallbackPatterns: [NSRegularExpression] = [
    try! NSRegularExpression(pattern: "/(?:un)?favorite/topic/\\d+\\?once=(\\d+)", options: .caseInsensitive),
    try! NSRegularExpression(pattern: "/(?:un)?favorite/node/\\d+\\?once=(\\d+)", options: .caseInsensitive),
    try! NSRegularExpression(pattern: "/signout\\?once=(\\d+)", options: .caseInsensitive),
    try! NSRegularExpression(pattern: "deleteNotification\\(\\d+,\\s*(\\d+)\\)", options: .caseInsensitive),
    try! NSRegularExpression(pattern: "[?&]once=(\\d+)", options: .caseInsensitive),
  ]
  private static let digitsRegex = try! NSRegularExpression(pattern: "^\\d+$")
  private static let collapseSpacesRegex = try! NSRegularExpression(pattern: "\\s+")
  private static let memberHrefRegex = try! NSRegularExpression(
    pattern: "^(?:https?://[^/]+)?/(?:member|u)/([^/?#]+)",
    options: .caseInsensitive
  )
  private static let nodeHrefRegex = try! NSRegularExpression(
    pattern: "^/go/([^/?#]+)",
    options: .caseInsensitive
  )
  private static let replyHashRegex = try! NSRegularExpression(pattern: "#r_(\\d+)", options: .caseInsensitive)
  private static let replyPageRegex = try! NSRegularExpression(pattern: "[?&]p=(\\d+)", options: .caseInsensitive)
  private static let floorNumberRegex = try! NSRegularExpression(pattern: "#(\\d+)")
  private static let digitsExtractRegex = try! NSRegularExpression(pattern: "(\\d+)")
  private static let leadingReplyAtFillerRegex = try! NSRegularExpression(
    pattern: "^(?:&nbsp;|[ \\t]|<br\\s*/?>)+",
    options: .caseInsensitive
  )

  private static let sharedIsoFormatterWithColon: ISO8601DateFormatter = {
    let fmt = ISO8601DateFormatter()
    fmt.formatOptions = [.withInternetDateTime]
    return fmt
  }()

  private static let timestampDateFormats = [
    "yyyy-MM-dd HH:mm:ss ZZZZZ",
    "yyyy-MM-dd'T'HH:mm:ssZZZZZ",
    "yyyy-MM-dd HH:mm:ss Z",
    "yyyy-MM-dd HH:mm:ss",
  ]

  static let jsonEncoder: JSONEncoder = {
    let encoder = JSONEncoder()
    return encoder
  }()

  static func encodeJson<T: Encodable>(_ value: T) throws -> String {
    let data = try jsonEncoder.encode(value)
    return String(data: data, encoding: .utf8) ?? "{}"
  }

  static func normalizeAvatarUrl(_ url: String?) -> String? {
    guard let url, !url.isEmpty else { return nil }
    if url.hasPrefix("//") {
      return "https:\(url)"
    }
    return url
  }

  static func collapseSpaces(_ input: String) -> String {
    let range = NSRange(input.startIndex..<input.endIndex, in: input)
    return collapseSpacesRegex
      .stringByReplacingMatches(in: input, options: [], range: range, withTemplate: " ")
      .trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private static func asciiDigit(_ c: UInt8) -> Int? {
    (c >= 48 && c <= 57) ? Int(c - 48) : nil
  }

  private static func parseTwoDigits(_ bytes: ArraySlice<UInt8>, at offset: Int) -> Int? {
    let i = bytes.startIndex + offset
    guard i + 1 < bytes.endIndex,
          let a = asciiDigit(bytes[i]),
          let b = asciiDigit(bytes[i + 1]) else { return nil }
    return a * 10 + b
  }

  private static func parseFourDigits(_ bytes: ArraySlice<UInt8>, at offset: Int) -> Int? {
    let i = bytes.startIndex + offset
    guard i + 3 < bytes.endIndex,
          let a = asciiDigit(bytes[i]),
          let b = asciiDigit(bytes[i + 1]),
          let c = asciiDigit(bytes[i + 2]),
          let d = asciiDigit(bytes[i + 3]) else { return nil }
    return a * 1000 + b * 100 + c * 10 + d
  }

  static func parseV2exTimestamp(_ raw: String?) -> Int {
    guard let raw else { return 0 }
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return 0 }

    let bytes = Array(trimmed.utf8)
    let slice = bytes[bytes.startIndex..<bytes.endIndex]
    // Fast path for "YYYY-MM-DD[ T]HH:mm:ss[ ±HH:?MM|Z]" (covers 99.9% of V2EX timestamps)
    if slice.count >= 19,
       let year = parseFourDigits(slice, at: 0),
       slice[slice.startIndex + 4] == 45, // '-'
       let month = parseTwoDigits(slice, at: 5),
       slice[slice.startIndex + 7] == 45, // '-'
       let day = parseTwoDigits(slice, at: 8),
       (slice[slice.startIndex + 10] == 32 || slice[slice.startIndex + 10] == 84), // ' ' or 'T'
       let hour = parseTwoDigits(slice, at: 11),
       slice[slice.startIndex + 13] == 58, // ':'
       let minute = parseTwoDigits(slice, at: 14),
       slice[slice.startIndex + 16] == 58, // ':'
       let second = parseTwoDigits(slice, at: 17) {
      var tzOffsetSeconds: Int?
      var idx = slice.startIndex + 19
      while idx < slice.endIndex && slice[idx] == 32 {
        idx += 1
      }
      if idx == slice.endIndex {
        tzOffsetSeconds = 0
      } else if slice[idx] == 90 || slice[idx] == 122 { // 'Z' or 'z'
        tzOffsetSeconds = 0
      } else if slice[idx] == 43 || slice[idx] == 45 { // '+' or '-'
        let sign = slice[idx] == 43 ? 1 : -1
        let remStart = idx + 1
        let rem = slice[remStart..<slice.endIndex]
        if rem.count >= 5,
           rem[rem.startIndex + 2] == 58,
           let tzH = parseTwoDigits(rem, at: 0),
           let tzM = parseTwoDigits(rem, at: 3) {
          tzOffsetSeconds = sign * (tzH * 3600 + tzM * 60)
        } else if rem.count >= 4,
                  let tzH = parseTwoDigits(rem, at: 0),
                  let tzM = parseTwoDigits(rem, at: 2) {
          tzOffsetSeconds = sign * (tzH * 3600 + tzM * 60)
        }
      }
      if let tzOffset = tzOffsetSeconds {
        var tmVal = tm()
        tmVal.tm_year = Int32(year - 1900)
        tmVal.tm_mon = Int32(month - 1)
        tmVal.tm_mday = Int32(day)
        tmVal.tm_hour = Int32(hour)
        tmVal.tm_min = Int32(minute)
        tmVal.tm_sec = Int32(second)
        let utc = Int(timegm(&tmVal))
        if utc != -1 {
          return utc - tzOffset
        }
      }
    }

    var normalized = trimmed
    if let spaceIdx = normalized.firstIndex(of: " "),
       normalized.distance(from: normalized.startIndex, to: spaceIdx) == 10 {
      normalized.replaceSubrange(spaceIdx...spaceIdx, with: "T")
    }
    normalized = normalized.replacingOccurrences(of: " +", with: "+")
    normalized = normalized.replacingOccurrences(of: " -", with: "-")

    if let date = sharedIsoFormatterWithColon.date(from: normalized) {
      return Int(date.timeIntervalSince1970)
    }

    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(secondsFromGMT: 8 * 3600)
    for format in timestampDateFormats {
      formatter.dateFormat = format
      if let date = formatter.date(from: normalized) ?? formatter.date(from: trimmed) {
        return Int(date.timeIntervalSince1970)
      }
    }
    return 0
  }

  static func firstCapture(_ regex: NSRegularExpression, in text: String, group: Int = 1) -> String? {
    let range = NSRange(text.startIndex..<text.endIndex, in: text)
    guard let match = regex.firstMatch(in: text, options: [], range: range),
          group < match.numberOfRanges else { return nil }
    let capRange = match.range(at: group)
    guard capRange.location != NSNotFound, let swiftRange = Range(capRange, in: text) else {
      return nil
    }
    return String(text[swiftRange])
  }

  static func parseNumericIdList(_ raw: String?) -> [Int] {
    guard let raw, !raw.isEmpty else { return [] }
    var seen = Set<Int>()
    var ids: [Int] = []
    for part in raw.split(separator: ",") {
      let trimmed = part.trimmingCharacters(in: .whitespacesAndNewlines)
      if let num = Int(trimmed), num > 0, !seen.contains(num) {
        seen.insert(num)
        ids.append(num)
      }
    }
    return ids
  }

  static func parseWebBlacklist(rawHtml: String) -> WebBlacklistDTO {
    let blockedRaw = firstCapture(blockedRegex, in: rawHtml)
    let ignoredRaw = firstCapture(ignoredRegex, in: rawHtml)
    return WebBlacklistDTO(
      hasBlacklistMarker: blockedRaw != nil || ignoredRaw != nil,
      blockedMemberIds: parseNumericIdList(blockedRaw),
      ignoredTopicIds: parseNumericIdList(ignoredRaw)
    )
  }

  static func parseOnce(rawHtml: String, doc: LibxmlDocument) -> String? {
    if let root = doc.rootElement {
      let inputs = HtmlDom.findAll(root) { node in
        HtmlDom.hasTag(node, "input")
          && HtmlDom.attr(node, "name")?.caseInsensitiveCompare("once") == .orderedSame
      }
      for input in inputs {
        if let val = HtmlDom.attr(input, "value"),
           !val.isEmpty,
           firstCapture(digitsRegex, in: val, group: 0) != nil {
          return val
        }
      }
    }
    for regex in onceFallbackPatterns {
      if let found = firstCapture(regex, in: rawHtml) {
        return found
      }
    }
    return nil
  }

  static func parseMemberUsername(fromHref href: String?) -> String? {
    guard let href else { return nil }
    return firstCapture(memberHrefRegex, in: href)
  }

  static func parseNodeName(fromHref href: String?) -> String? {
    guard let href else { return nil }
    return firstCapture(nodeHrefRegex, in: href)
  }

  static func parseReplyLinkHref(_ href: String?) -> (targetReplyId: Int?, targetPage: Int?) {
    guard let href, !href.isEmpty else { return (nil, nil) }
    let replyId = firstCapture(replyHashRegex, in: href).flatMap(Int.init)
    let page = firstCapture(replyPageRegex, in: href).flatMap(Int.init)
    return (
      replyId.flatMap { $0 > 0 ? $0 : nil },
      page.flatMap { $0 > 0 ? $0 : nil }
    )
  }

  static func extractFloorNumber(from text: String) -> Int? {
    guard let raw = firstCapture(floorNumberRegex, in: text),
          let num = Int(raw), num > 0 else { return nil }
    return num
  }

  static func extractFirstPositiveInt(from text: String) -> Int? {
    guard let raw = firstCapture(digitsExtractRegex, in: text),
          let num = Int(raw), num > 0 else { return nil }
    return num
  }

  static func isProBadgePresent(in scope: xmlNodePtr) -> Bool {
    if HtmlDom.findFirst(scope, where: { node in
      let cls = HtmlDom.attr(node, "class")
      if let cls {
        let tokens = cls.split(whereSeparator: { $0.isWhitespace }).map { $0.lowercased() }
        if tokens.contains("badge-pro")
            || tokens.contains("badge_pro")
            || tokens.contains("badgepro")
            || (tokens.contains("badge") && tokens.contains("pro")) {
          return true
        }
      }
      if HtmlDom.hasTag(node, "span") {
        let text = HtmlDom.plainText(node)
        if text.caseInsensitiveCompare("PRO") == .orderedSame {
          return true
        }
      }
      return false
    }) != nil {
      return true
    }
    return false
  }

  static func stripHtmlString(_ html: String) -> String {
    guard !html.isEmpty else { return "" }
    let wrapped = "<div>\(html)</div>"
    guard let doc = LibxmlDocument(html: wrapped), let root = doc.rootElement else {
      return html.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    let container = HtmlDom.findFirst(root) { HtmlDom.hasTag($0, "div") } ?? root
    return HtmlDom.plainText(container)
  }

  static func stripLeadingReplyAtFiller(_ html: String) -> String {
    var working = html
    while true {
      let range = NSRange(working.startIndex..<working.endIndex, in: working)
      guard let match = leadingReplyAtFillerRegex.firstMatch(in: working, options: [], range: range),
            match.range.location == 0,
            let swiftRange = Range(match.range, in: working) else {
        break
      }
      working.removeSubrange(swiftRange)
    }
    return working
  }

  static func stripReplyAtPrefix(
    doc: htmlDocPtr,
    contentNode: xmlNodePtr,
    renderedHtml: String
  ) -> (contentWithoutReplyAt: String?, contentRenderedWithoutReplyAt: String?) {
    guard !renderedHtml.isEmpty,
          let replyAtSpan = HtmlDom.findFirst(contentNode, where: {
            HtmlDom.hasTag($0, "span") && HtmlDom.hasClass($0, "reply-at")
          }) else {
      return (nil, nil)
    }

    xmlUnlinkNode(replyAtSpan)
    xmlFreeNode(replyAtSpan)

    let remaining = HtmlDom.innerHtml(doc, contentNode)
    let strippedHtml = stripLeadingReplyAtFiller(remaining).trimmingCharacters(in: .whitespacesAndNewlines)
    let plain = HtmlDom.plainText(contentNode)
    return (plain, strippedHtml)
  }

  static func extractAvatar(in scope: xmlNodePtr) -> (avatar: String?, uid: Int?) {
    guard let img = HtmlDom.findFirst(scope, where: {
      HtmlDom.hasTag($0, "img") && HtmlDom.hasClass($0, "avatar")
    }) else {
      return (nil, nil)
    }
    let rawSrc = HtmlDom.attr(img, "data-src") ?? HtmlDom.attr(img, "src")
    let avatar = normalizeAvatarUrl(rawSrc)
    let uid = HtmlDom.attr(img, "data-uid").flatMap(Int.init).flatMap { $0 > 0 ? $0 : nil }
    return (avatar, uid)
  }
}
