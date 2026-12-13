import Foundation
import libxml2

enum WebTopicsParser {
  private static let fromClassRegex = try! NSRegularExpression(
    pattern: "\\bfrom_(\\d+)\\b",
    options: .caseInsensitive
  )
  private static let topicHrefRegex = try! NSRegularExpression(
    pattern: "^/t/(\\d+)(?:#reply(\\d+))?$",
    options: .caseInsensitive
  )
  private static let lastReplyRegex = try! NSRegularExpression(
    pattern: "(?:最后回复来自|last reply from)\\s*([\\s\\S]+)$",
    options: .caseInsensitive
  )

  static func parseToJson(
    html: String,
    page: Int,
    defaultNodeName: String?,
    defaultNodeTitle: String?
  ) throws -> String {
    let result = parse(
      html: html,
      page: page,
      defaultNodeName: defaultNodeName,
      defaultNodeTitle: defaultNodeTitle
    )
    return try V2exHtmlUtils.encodeJson(result)
  }

  static func parse(
    html: String,
    page: Int,
    defaultNodeName: String?,
    defaultNodeTitle: String?
  ) -> PaginatedTopicsDTO {
    let blacklist = V2exHtmlUtils.parseWebBlacklist(rawHtml: html)
    let blockedSet = Set(blacklist.blockedMemberIds)
    let ignoredSet = Set(blacklist.ignoredTopicIds)

    guard let doc = LibxmlDocument(html: html), let root = doc.rootElement else {
      return PaginatedTopicsDTO(items: [], page: page, hasMore: false, source: "web")
    }

    var items: [TopicSummaryDTO] = []
    var seen = Set<Int>()

    let cells = HtmlDom.findAll(root) { node in
      guard HtmlDom.hasTag(node, "div"), let cls = HtmlDom.attr(node, "class") else {
        return false
      }
      guard HtmlDom.hasClassToken(cls, "cell") else { return false }
      return HtmlDom.hasClassToken(cls, "item")
        || V2exHtmlUtils.firstCapture(fromClassRegex, in: cls) != nil
    }

    for cell in cells {
      let cellClass = HtmlDom.attr(cell, "class") ?? ""
      let memberId = V2exHtmlUtils.firstCapture(fromClassRegex, in: cellClass)
        .flatMap(Int.init)
        .flatMap { $0 > 0 ? $0 : nil }

      guard let itemTitleSpan = findCellElement(cell, where: {
        HtmlDom.hasTag($0, "span") && HtmlDom.hasClass($0, "item_title")
      }),
      let titleAnchor = HtmlDom.findFirst(itemTitleSpan, where: {
        HtmlDom.hasTag($0, "a")
          && V2exHtmlUtils.firstCapture(topicHrefRegex, in: HtmlDom.attr($0, "href") ?? "") != nil
      }),
      let titleHref = HtmlDom.attr(titleAnchor, "href"),
      let idStr = V2exHtmlUtils.firstCapture(topicHrefRegex, in: titleHref, group: 1),
      let id = Int(idStr), id > 0 else {
        continue
      }

      if seen.contains(id) { continue }
      seen.insert(id)

      if blacklist.hasBlacklistMarker {
        if ignoredSet.contains(id) { continue }
        if let memberId, blockedSet.contains(memberId) { continue }
      }

      let title = HtmlDom.plainText(titleAnchor)
      let repliesFromHash = V2exHtmlUtils.firstCapture(topicHrefRegex, in: titleHref, group: 2)
        .flatMap(Int.init) ?? 0

      var replies = repliesFromHash
      if let countLink = findCellElement(cell, where: {
        HtmlDom.hasTag($0, "a") && (HtmlDom.hasClass($0, "count_livid") || HtmlDom.hasClass($0, "count_orange"))
      }), let parsedCount = Int(HtmlDom.plainText(countLink)) {
        replies = parsedCount
      }

      let avatarImg = findCellElement(cell) { HtmlDom.hasTag($0, "img") && HtmlDom.hasClass($0, "avatar") }
      let avatar = V2exHtmlUtils.normalizeAvatarUrl(
        avatarImg.flatMap { HtmlDom.attr($0, "data-src") ?? HtmlDom.attr($0, "src") }
      )

      var username: String?
      if let strongMember = findCellElement(cell, where: { node in
        HtmlDom.hasTag(node, "a")
          && (node.pointee.parent.map { HtmlDom.hasTag($0, "strong") } ?? false)
          && V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr(node, "href")) != nil
      }) {
        username = V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr(strongMember, "href"))
      } else if let anyMember = findCellElement(cell, where: {
        HtmlDom.hasTag($0, "a") && V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr($0, "href")) != nil
      }) {
        username = V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr(anyMember, "href"))
      }

      let isPro = findCellElement(cell, where: { node in
        guard let cls = HtmlDom.attr(node, "class") else { return false }
        let tokens = cls.split(whereSeparator: { $0.isWhitespace }).map { $0.lowercased() }
        return tokens.contains("badge") && tokens.contains("pro")
      }) != nil

      var nodeName = defaultNodeName
      var nodeTitle = defaultNodeTitle ?? defaultNodeName
      if let nodeAnchor = findCellElement(cell, where: {
        HtmlDom.hasTag($0, "a")
          && HtmlDom.hasClass($0, "node")
          && V2exHtmlUtils.parseNodeName(fromHref: HtmlDom.attr($0, "href")) != nil
      }) {
        nodeName = V2exHtmlUtils.parseNodeName(fromHref: HtmlDom.attr(nodeAnchor, "href"))
        let text = HtmlDom.plainText(nodeAnchor)
        if !text.isEmpty {
          nodeTitle = text
        } else {
          nodeTitle = nodeName
        }
      }

      var lastReplyBy: String?
      if let topicInfoSpan = findCellElement(cell, where: {
        HtmlDom.hasTag($0, "span") && HtmlDom.hasClass($0, "topic_info")
      }) {
        let infoText = HtmlDom.plainText(topicInfoSpan)
        if V2exHtmlUtils.firstCapture(lastReplyRegex, in: infoText, group: 0) != nil {
          let strongs = HtmlDom.findAll(topicInfoSpan) { HtmlDom.hasTag($0, "strong") }
          if let lastStrong = strongs.last,
             let memberLink = HtmlDom.findFirst(lastStrong, where: {
               HtmlDom.hasTag($0, "a") && V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr($0, "href")) != nil
             }) {
            lastReplyBy = V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr(memberLink, "href"))
          }
        }
      }

      var created = 0
      if let timeSpan = findCellElement(cell, where: { node in
        guard HtmlDom.hasTag(node, "span"), let titleAttr = HtmlDom.attr(node, "title") else { return false }
        return V2exHtmlUtils.parseV2exTimestamp(titleAttr) > 0
      }) {
        created = V2exHtmlUtils.parseV2exTimestamp(HtmlDom.attr(timeSpan, "title"))
      }

      let memberDto: TopicMemberDTO? = username.map {
        TopicMemberDTO(id: memberId, username: $0, avatar: avatar, isPro: isPro ? true : nil)
      }
      let nodeDto: TopicNodeDTO? = nodeName.map {
        TopicNodeDTO(name: $0, title: (nodeTitle?.isEmpty == false ? nodeTitle! : $0), avatar: nil)
      }

      items.append(
        TopicSummaryDTO(
          id: id,
          title: title,
          content: nil,
          contentRendered: nil,
          url: nil,
          replies: replies,
          created: created,
          lastModified: nil,
          lastTouched: created > 0 ? created : nil,
          lastReplyBy: lastReplyBy,
          member: memberDto,
          node: nodeDto
        )
      )
    }

    let nextPagePattern = try! NSRegularExpression(pattern: "[?&]p=\(page + 1)(?:[\"'&]|\\b)", options: .caseInsensitive)
    let hasMore = !items.isEmpty && V2exHtmlUtils.firstCapture(nextPagePattern, in: html, group: 0) != nil

    return PaginatedTopicsDTO(
      items: items,
      page: page,
      hasMore: hasMore,
      source: "web"
    )
  }

  /// Walk inside `cell` stopping if a malformed nested `<div class="inner">` is encountered
  private static func findCellElement(_ cell: xmlNodePtr, where predicate: (xmlNodePtr) -> Bool) -> xmlNodePtr? {
    var stack: [xmlNodePtr] = []
    if var child = cell.pointee.children {
      var children: [xmlNodePtr] = []
      while true {
        children.append(child)
        guard let next = child.pointee.next else { break }
        child = next
      }
      stack.append(contentsOf: children.reversed())
    }
    while let node = stack.popLast() {
      if HtmlDom.isElement(node) {
        if HtmlDom.hasTag(node, "div") && HtmlDom.hasClass(node, "inner") {
          continue
        }
        if predicate(node) {
          return node
        }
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
}
