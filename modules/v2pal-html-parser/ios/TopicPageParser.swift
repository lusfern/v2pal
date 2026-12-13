import Foundation
import libxml2

enum TopicPageParser {
  private static let templatePreviewRegex = try! NSRegularExpression(
    pattern: "<template\\b[^>]*\\bid=[\"']reply-preview-(\\d+)[\"'][^>]*>([\\s\\S]*?)</template>",
    options: .caseInsensitive
  )
  private static let fromClassRegex = try! NSRegularExpression(
    pattern: "\\bfrom_(\\d+)\\b",
    options: .caseInsensitive
  )
  private static let replyIdAttrRegex = try! NSRegularExpression(
    pattern: "^r_(\\d+)$",
    options: .caseInsensitive
  )
  private static let supplementTimestampRegex = try! NSRegularExpression(
    pattern: "\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}:\\d{2}\\s*(?:[+-]\\d{2}:?\\d{2}|Z)"
  )
  private static let detailReplyCountRegex = try! NSRegularExpression(
    pattern: "(\\d+)\\s*(?:条回复|repl(?:y|ies))",
    options: .caseInsensitive
  )
  private static let imgTagRegex = try! NSRegularExpression(
    pattern: "<img\\b",
    options: .caseInsensitive
  )
  private static let unfavoriteTopicRegex = try! NSRegularExpression(
    pattern: "/unfavorite/topic/\\d+",
    options: .caseInsensitive
  )
  private static let topicThankedTextRegex = try! NSRegularExpression(
    pattern: "(?:感谢已发送|thanked)",
    options: .caseInsensitive
  )
  private static let quoteStripTailRegex = try! NSRegularExpression(
    pattern: "\\s*#\\d+.*$"
  )
  private static let onlyFloorRegex = try! NSRegularExpression(
    pattern: "^#\\d+$"
  )

  static func parseToJson(html: String, topicId: Int, page: Int) throws -> String {
    let payload = parse(html: html, topicId: topicId, page: page)
    return try V2exHtmlUtils.encodeJson(payload)
  }

  static func parse(html: String, topicId: Int, page: Int) -> TopicPagePayloadDTO {
    let blacklist = V2exHtmlUtils.parseWebBlacklist(rawHtml: html)

    guard let doc = LibxmlDocument(html: html), let root = doc.rootElement else {
      return TopicPagePayloadDTO(
        detail: nil,
        replies: PaginatedRepliesDTO(
          items: [],
          page: page,
          hasMore: false,
          source: "web",
          replyThreadStyle: nil,
          replyPreviews: nil,
          replyParentFieldName: nil
        ),
        actionState: TopicActionStateDTO(
          once: nil,
          isCollected: false,
          isThanked: false,
          thankedReplyIds: [],
          replyThanksMap: [:],
          supplements: [],
          canAppend: false
        ),
        blacklist: blacklist
      )
    }

    let supplements = parseSupplements(doc: doc.doc, root: root)
    let detail = parseTopicDetail(doc: doc.doc, root: root, topicId: topicId, supplements: supplements)
    let replies = parseTopicReplies(doc: doc.doc, root: root, rawHtml: html, page: page)
    let actionState = parseActionState(
      root: root,
      rawHtml: html,
      doc: doc,
      topicId: topicId,
      replies: replies.items,
      supplements: supplements
    )

    return TopicPagePayloadDTO(
      detail: detail,
      replies: replies,
      actionState: actionState,
      blacklist: blacklist
    )
  }

  // MARK: - Supplements

  private static func parseSupplements(doc: htmlDocPtr, root: xmlNodePtr) -> [TopicSupplementDTO] {
    var supplements: [TopicSupplementDTO] = []

    walkElements(root) { node in
      if isReplyElement(node) {
        return .stop
      }
      if HtmlDom.hasTag(node, "div") && HtmlDom.hasClass(node, "subtle") {
        if let contentNode = HtmlDom.findFirst(node, where: {
          HtmlDom.hasTag($0, "div") && HtmlDom.hasClass($0, "topic_content")
        }) {
          let rendered = HtmlDom.innerHtml(doc, contentNode)
          let content = HtmlDom.plainText(contentNode)
          let hasImg = V2exHtmlUtils.firstCapture(imgTagRegex, in: rendered, group: 0) != nil
          if !content.isEmpty || hasImg {
            let beforeNodes = collectChildrenBefore(target: contentNode, inside: node)
            let headerText = HtmlDom.plainText(ofNodeList: beforeNodes)
            let headerRaw = beforeNodes.map { nodeOuterHtml(doc, $0) }.joined()
            let timestamp =
              V2exHtmlUtils.firstCapture(supplementTimestampRegex, in: headerText, group: 0)
              ?? V2exHtmlUtils.firstCapture(supplementTimestampRegex, in: headerRaw, group: 0)
            let created = V2exHtmlUtils.parseV2exTimestamp(timestamp)
            var createdText: String? = nil
            if created == 0 {
              let parts = headerText.split(separator: "·", maxSplits: 1)
              if parts.count > 1 {
                let candidate = parts[1].trimmingCharacters(in: .whitespacesAndNewlines)
                if !candidate.isEmpty {
                  createdText = candidate
                }
              }
            }
            supplements.append(
              TopicSupplementDTO(
                id: supplements.count + 1,
                content: content,
                content_rendered: rendered,
                created: created,
                createdText: createdText
              )
            )
          }
        }
        return .skipChildren
      }
      return .continue
    }

    return supplements
  }

  // MARK: - Topic Detail

  private static func parseTopicDetail(
    doc: htmlDocPtr,
    root: xmlNodePtr,
    topicId: Int,
    supplements: [TopicSupplementDTO]
  ) -> TopicDetailDTO? {
    guard topicId > 0 else { return nil }

    if let canonicalLink = HtmlDom.findFirst(root, where: { node in
      HtmlDom.hasTag(node, "link")
        && HtmlDom.attr(node, "rel")?.caseInsensitiveCompare("canonical") == .orderedSame
        && HtmlDom.attr(node, "href") != nil
    }), let href = HtmlDom.attr(canonicalLink, "href") {
      let canonicalPattern = try! NSRegularExpression(pattern: "/t/(\\d+)(?:[/?#]|$)", options: .caseInsensitive)
      guard let matchedId = V2exHtmlUtils.firstCapture(canonicalPattern, in: href).flatMap(Int.init),
            matchedId == topicId else {
        return nil
      }
    }

    var headerNode: xmlNodePtr?
    var title = ""

    walkElements(root) { node in
      if HtmlDom.hasTag(node, "div") && HtmlDom.hasClass(node, "header") {
        if let h1 = HtmlDom.findFirst(node, where: { HtmlDom.hasTag($0, "h1") }) {
          let parsedTitle = HtmlDom.plainText(h1)
          if !parsedTitle.isEmpty {
            headerNode = node
            title = parsedTitle
            return .stop
          }
        }
      }
      return .continue
    }

    guard let validHeader = headerNode, !title.isEmpty else {
      return nil
    }

    var nodeName: String?
    var nodeTitle: String?
    if let nodeLink = HtmlDom.findFirst(validHeader, where: {
      HtmlDom.hasTag($0, "a") && V2exHtmlUtils.parseNodeName(fromHref: HtmlDom.attr($0, "href")) != nil
    }) {
      let rawName = V2exHtmlUtils.parseNodeName(fromHref: HtmlDom.attr(nodeLink, "href"))
      if let rawName {
        nodeName = rawName.removingPercentEncoding ?? rawName
        let parsedNodeTitle = HtmlDom.plainText(nodeLink)
        nodeTitle = parsedNodeTitle.isEmpty ? nodeName : parsedNodeTitle
      }
    }

    var username: String?
    if let smallGray = HtmlDom.findFirst(validHeader, where: {
      HtmlDom.hasTag($0, "small") && HtmlDom.hasClass($0, "gray")
    }), let memberLink = HtmlDom.findFirst(smallGray, where: {
      HtmlDom.hasTag($0, "a") && V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr($0, "href")) != nil
    }) {
      username = V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr(memberLink, "href"))
    }
    if username == nil,
       let memberLink = HtmlDom.findFirst(validHeader, where: {
         HtmlDom.hasTag($0, "a") && V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr($0, "href")) != nil
       }) {
      username = V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr(memberLink, "href"))
    }

    let (avatar, _) = V2exHtmlUtils.extractAvatar(in: validHeader)
    let isPro = V2exHtmlUtils.isProBadgePresent(in: validHeader)

    var created = 0
    if let timeSpan = HtmlDom.findFirst(validHeader, where: { node in
      guard HtmlDom.hasTag(node, "span"), let titleAttr = HtmlDom.attr(node, "title") else { return false }
      return V2exHtmlUtils.parseV2exTimestamp(titleAttr) > 0
    }) {
      created = V2exHtmlUtils.parseV2exTimestamp(HtmlDom.attr(timeSpan, "title"))
    }

    var contentRendered = ""
    var content = ""
    var repliesCount = 0
    var seenHeader = false
    var searchingBody = true

    walkElements(root) { node in
      if node == validHeader {
        seenHeader = true
        return .skipChildren
      }
      guard seenHeader else { return .continue }

      if searchingBody && HtmlDom.hasTag(node, "div") {
        if isReplyElement(node) || HtmlDom.hasClass(node, "subtle") || HtmlDom.hasClass(node, "topic_buttons") {
          searchingBody = false
        } else if HtmlDom.hasClass(node, "topic_content") {
          contentRendered = HtmlDom.innerHtml(doc, node)
          content = HtmlDom.plainText(node)
          searchingBody = false
          return .skipChildren
        }
      }

      if repliesCount == 0 && HtmlDom.hasTag(node, "span") && HtmlDom.hasClass(node, "gray") {
        let text = HtmlDom.plainText(node)
        if let countStr = V2exHtmlUtils.firstCapture(detailReplyCountRegex, in: text),
           let count = Int(countStr) {
          repliesCount = count
        }
      }
      return .continue
    }

    let memberDto: TopicMemberDTO? = username.map {
      TopicMemberDTO(id: nil, username: $0, avatar: avatar, isPro: isPro ? true : nil)
    }
    let nodeDto: TopicNodeDTO? = nodeName.map {
      TopicNodeDTO(name: $0, title: (nodeTitle?.isEmpty == false ? nodeTitle! : $0), avatar: nil)
    }

    return TopicDetailDTO(
      id: topicId,
      title: title,
      content: content,
      contentRendered: contentRendered.isEmpty ? nil : contentRendered,
      url: "https://www.v2ex.com/t/\(topicId)",
      replies: repliesCount,
      created: created,
      member: memberDto,
      node: nodeDto,
      supplements: supplements.isEmpty ? nil : supplements
    )
  }

  // MARK: - Replies

  private static func parseTopicReplies(
    doc: htmlDocPtr,
    root: xmlNodePtr,
    rawHtml: String,
    page: Int
  ) -> PaginatedRepliesDTO {
    let replyPreviews = parseReplyPreviews(rawHtml: rawHtml)

    var replyParentFieldName: String?
    if let parentInput = HtmlDom.findFirst(root, where: {
      HtmlDom.hasTag($0, "input") && HtmlDom.attr($0, "id")?.caseInsensitiveCompare("reply_parent_id") == .orderedSame
    }) {
      let trimmed = HtmlDom.attr(parentInput, "name")?.trimmingCharacters(in: .whitespacesAndNewlines)
      if let trimmed, !trimmed.isEmpty {
        replyParentFieldName = trimmed
      }
    }

    let containerNode = HtmlDom.findFirst(root) {
      HtmlDom.hasTag($0, "div") && HtmlDom.hasClass($0, "reply-threads")
    }
    let scopeNode = containerNode ?? root
    let threadStyle = detectReplyThreadStyle(containerNode: containerNode, scopeNode: scopeNode)

    var items: [ReplyDTO] = []
    var seen = Set<Int>()
    var orphanSeq = 0

    walkElements(scopeNode) { node in
      guard HtmlDom.hasTag(node, "div") else { return .continue }

      if let replyId = extractReplyId(from: node) {
        if !seen.contains(replyId) {
          seen.insert(replyId)
          let groupNodes = findDirectNestedReplyGroups(in: node)
          let parentReply = parseSingleReplyBlock(doc: doc, id: replyId, replyNode: node, excludedGroups: groupNodes)
          items.append(parentReply)

          for groupNode in groupNodes {
            parseGroupChildren(groupNode: groupNode, doc: doc, rootId: replyId, isOrphan: false, seen: &seen, out: &items)
          }
        }
        return .skipChildren
      }

      if HtmlDom.hasClass(node, "reply-group") {
        orphanSeq += 1
        let orphanRootId = -orphanSeq
        parseGroupChildren(groupNode: node, doc: doc, rootId: orphanRootId, isOrphan: true, seen: &seen, out: &items)
        return .skipChildren
      }

      return .continue
    }

    let nextPagePattern = try! NSRegularExpression(pattern: "[?&]p=\(page + 1)(?:[\"'&#]|\\b)", options: .caseInsensitive)
    var maxPage = page
    for input in HtmlDom.findAll(root, where: {
      HtmlDom.hasTag($0, "input") && HtmlDom.hasClass($0, "page_input")
    }) {
      if let maxAttr = HtmlDom.attr(input, "max").flatMap(Int.init), maxAttr > maxPage {
        maxPage = maxAttr
      }
    }
    let hasNextPageLink = V2exHtmlUtils.firstCapture(nextPagePattern, in: rawHtml, group: 0) != nil
    let hasMore = !items.isEmpty && (hasNextPageLink || maxPage > page)

    return PaginatedRepliesDTO(
      items: items,
      page: page,
      hasMore: hasMore,
      source: "web",
      replyThreadStyle: threadStyle,
      replyPreviews: replyPreviews,
      replyParentFieldName: replyParentFieldName
    )
  }

  private static func parseReplyPreviews(rawHtml: String) -> [String: ReplyPreviewDTO]? {
    guard rawHtml.localizedCaseInsensitiveContains("reply-preview-") else { return nil }
    let range = NSRange(rawHtml.startIndex..<rawHtml.endIndex, in: rawHtml)
    let matches = templatePreviewRegex.matches(in: rawHtml, options: [], range: range)
    guard !matches.isEmpty else { return nil }

    var previews: [String: ReplyPreviewDTO] = [:]
    for match in matches {
      guard match.numberOfRanges >= 3,
            let idRange = Range(match.range(at: 1), in: rawHtml),
            let innerRange = Range(match.range(at: 2), in: rawHtml),
            let id = Int(rawHtml[idRange]), id > 0 else {
        continue
      }
      let innerHtml = String(rawHtml[innerRange])
      guard let fragDoc = LibxmlDocument(html: "<div>\(innerHtml)</div>"),
            let fragRoot = fragDoc.rootElement else {
        continue
      }

      var avatar: String?
      if let img = HtmlDom.findFirst(fragRoot, where: { HtmlDom.hasTag($0, "img") }) {
        avatar = V2exHtmlUtils.normalizeAvatarUrl(HtmlDom.attr(img, "src") ?? HtmlDom.attr(img, "data-src"))
      }

      var username = "未知用户"
      if let memberLink = HtmlDom.findFirst(fragRoot, where: {
        HtmlDom.hasTag($0, "a") && V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr($0, "href")) != nil
      }) {
        let text = HtmlDom.plainText(memberLink)
        if !text.isEmpty {
          username = text
        } else if let slug = V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr(memberLink, "href")) {
          username = slug.removingPercentEncoding ?? slug
        }
      } else if let darkLink = HtmlDom.findFirst(fragRoot, where: {
        HtmlDom.hasTag($0, "a") && HtmlDom.hasClass($0, "dark")
      }) {
        let text = HtmlDom.plainText(darkLink)
        if !text.isEmpty { username = text }
      } else if let strong = HtmlDom.findFirst(fragRoot, where: { HtmlDom.hasTag($0, "strong") }) {
        let text = HtmlDom.plainText(strong)
        if !text.isEmpty { username = text }
      }

      var floor: Int?
      if let quoteNo = HtmlDom.findFirst(fragRoot, where: {
        (HtmlDom.hasTag($0, "span") || HtmlDom.hasTag($0, "a")) && HtmlDom.hasClass($0, "reply-quote-no")
      }) {
        floor = V2exHtmlUtils.extractFirstPositiveInt(from: HtmlDom.plainText(quoteNo))
      } else if let noSpan = HtmlDom.findFirst(fragRoot, where: {
        HtmlDom.hasTag($0, "span") && HtmlDom.hasClass($0, "no")
      }) {
        floor = V2exHtmlUtils.extractFirstPositiveInt(from: HtmlDom.plainText(noSpan))
      } else {
        floor = V2exHtmlUtils.extractFloorNumber(from: HtmlDom.plainText(fragRoot))
      }

      var createdText: String?
      if let ago = HtmlDom.findFirst(fragRoot, where: {
        HtmlDom.hasTag($0, "span") && HtmlDom.hasClass($0, "ago")
      }) {
        let text = HtmlDom.plainText(ago)
        if !text.isEmpty { createdText = text }
      }

      var contentRendered = ""
      var content = ""
      if let contentNode = HtmlDom.findFirst(fragRoot, where: {
        HtmlDom.hasTag($0, "div") && HtmlDom.hasClass($0, "reply_content")
      }) {
        contentRendered = HtmlDom.innerHtml(fragDoc.doc, contentNode)
        content = HtmlDom.plainText(contentNode)
      }

      previews[String(id)] = ReplyPreviewDTO(
        id: id,
        username: username,
        avatar: avatar,
        floor: floor,
        createdText: createdText,
        content: content,
        contentRendered: contentRendered.isEmpty ? nil : contentRendered
      )
    }

    return previews.isEmpty ? nil : previews
  }

  private static func detectReplyThreadStyle(containerNode: xmlNodePtr?, scopeNode: xmlNodePtr) -> String? {
    if let containerNode {
      let cls = HtmlDom.attr(containerNode, "class")
      if HtmlDom.hasClassToken(cls, "reply-threads-off") { return "off" }
      if HtmlDom.hasClassToken(cls, "reply-threads-a") { return "strip" }
      if HtmlDom.hasClassToken(cls, "reply-threads-b") { return "badge" }
      if HtmlDom.hasClassToken(cls, "reply-threads-c") { return "nested" }
      if HtmlDom.hasClassToken(cls, "reply-threads-d") { return "tree" }
      if HtmlDom.hasClassToken(cls, "reply-threads-f") { return "lines" }
      if HtmlDom.hasClassToken(cls, "reply-threads-e") || HtmlDom.hasClassToken(cls, "reply-threads-g") {
        return "quote"
      }
    }

    var hasReplyGroup = false
    var hasDataDepth = false
    var hasReplyQuote = false
    var hasBadgeMarker = false
    var hasLineTo = false
    var hasDataParentId = false
    var hasReplyStrip = false

    walkElements(scopeNode) { node in
      let cls = HtmlDom.attr(node, "class")
      if !hasReplyGroup && HtmlDom.hasClassToken(cls, "reply-group") { hasReplyGroup = true }
      if !hasDataDepth, let d = HtmlDom.attr(node, "data-depth"), Int(d) != nil { hasDataDepth = true }
      if !hasReplyQuote && HtmlDom.hasClassToken(cls, "reply-quote") { hasReplyQuote = true }
      if !hasBadgeMarker {
        if let p = HtmlDom.attr(node, "data-reply-preview"), Int(p) != nil {
          hasBadgeMarker = true
        } else if HtmlDom.hasClassToken(cls, "reply-answered") {
          hasBadgeMarker = true
        }
      }
      if !hasLineTo && HtmlDom.hasClassToken(cls, "reply-line-to") { hasLineTo = true }
      if !hasDataParentId, let pid = HtmlDom.attr(node, "data-parent-id"), Int(pid) != nil {
        hasDataParentId = true
      }
      if !hasReplyStrip && HtmlDom.hasClassToken(cls, "reply-strip") { hasReplyStrip = true }
      return .continue
    }

    if hasReplyGroup { return "nested" }
    if hasDataDepth { return "tree" }
    if hasReplyQuote { return "quote" }
    if hasBadgeMarker { return "badge" }
    if hasLineTo { return "lines" }
    if hasDataParentId && !hasReplyStrip { return "lines" }
    if hasReplyStrip { return "strip" }
    if containerNode != nil { return "off" }
    return nil
  }

  private static func parseGroupChildren(
    groupNode: xmlNodePtr,
    doc: htmlDocPtr,
    rootId: Int,
    isOrphan: Bool,
    seen: inout Set<Int>,
    out: inout [ReplyDTO]
  ) {
    walkElements(groupNode) { node in
      guard HtmlDom.hasTag(node, "div"), let childId = extractReplyId(from: node) else {
        return .continue
      }
      if !seen.contains(childId) {
        seen.insert(childId)
        var parsed = parseSingleReplyBlock(doc: doc, id: childId, replyNode: node, excludedGroups: [])
        parsed.threadGroupRootId = rootId
        parsed.threadGroupOrphan = isOrphan ? true : nil
        parsed.threadDepth = 1
        if parsed.parentId == nil && !isOrphan {
          parsed.parentId = rootId
        }
        out.append(parsed)
      }
      return .skipChildren
    }
  }

  private static func parseSingleReplyBlock(
    doc: htmlDocPtr,
    id: Int,
    replyNode: xmlNodePtr,
    excludedGroups: [xmlNodePtr]
  ) -> ReplyDTO {
    let excludedGroupSet = Set(excludedGroups)
    let clsAttr = HtmlDom.attr(replyNode, "class") ?? ""
    var memberId: Int? = V2exHtmlUtils.firstCapture(fromClassRegex, in: clsAttr).flatMap(Int.init).flatMap { $0 > 0 ? $0 : nil }

    var parentId: Int? = HtmlDom.attr(replyNode, "data-parent-id").flatMap(Int.init).flatMap { $0 > 0 ? $0 : nil }
    let threadDepth: Int? = HtmlDom.attr(replyNode, "data-depth")?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
      ? HtmlDom.attr(replyNode, "data-depth").flatMap { Int($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
      : nil

    let contentNode = findFirstExcluding(replyNode, excluding: excludedGroupSet) {
      HtmlDom.hasTag($0, "div") && HtmlDom.hasClass($0, "reply_content")
    }
    let contentRendered = contentNode.map { HtmlDom.innerHtml(doc, $0) } ?? ""
    let content = contentNode.map { HtmlDom.plainText($0) } ?? ""
    let (contentWithoutReplyAt, contentRenderedWithoutReplyAt) = contentNode.map {
      V2exHtmlUtils.stripReplyAtPrefix(doc: doc, contentNode: $0, renderedHtml: contentRendered)
    } ?? (nil, nil)

    // Partition pre-content & post-content nodes (excluding nested .reply-group)
    var preContentNodes: [xmlNodePtr] = []
    var postContentNodes: [xmlNodePtr] = []
    var seenContent = false

    walkElements(replyNode) { node in
      if excludedGroupSet.contains(node) { return .skipChildren }
      if node == replyNode { return .continue }
      if let contentNode, node == contentNode {
        seenContent = true
        return .skipChildren
      }
      if seenContent {
        postContentNodes.append(node)
      } else {
        preContentNodes.append(node)
      }
      return .continue
    }

    let preSearchRoots = contentNode != nil ? preContentNodes : [replyNode]

    // 1. replyStrip
    var replyStrip: ReplyStripMetaDTO?
    if let stripNode = findFirstInList(preSearchRoots, excluding: excludedGroupSet, where: {
      HtmlDom.hasTag($0, "a") && HtmlDom.hasClass($0, "reply-strip")
    }) {
      let hrefMeta = V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr(stripNode, "href"))
      let whoNode = HtmlDom.findFirst(stripNode) { HtmlDom.hasTag($0, "span") && HtmlDom.hasClass($0, "reply-strip-who") }
      let textNode = HtmlDom.findFirst(stripNode) { HtmlDom.hasTag($0, "span") && HtmlDom.hasClass($0, "reply-strip-text") }
      let whoRaw = whoNode.map { V2exHtmlUtils.collapseSpaces(HtmlDom.plainText($0)) } ?? ""
      let stripPlain = HtmlDom.plainText(stripNode)
      let floorNum = V2exHtmlUtils.extractFloorNumber(from: whoRaw) ?? V2exHtmlUtils.extractFloorNumber(from: stripPlain)
      let whoRange = NSRange(whoRaw.startIndex..<whoRaw.endIndex, in: whoRaw)
      let whoCleanCandidate = quoteStripTailRegex
        .stringByReplacingMatches(in: whoRaw, options: [], range: whoRange, withTemplate: "")
        .trimmingCharacters(in: .whitespacesAndNewlines)
      let whoClean = whoCleanCandidate.isEmpty ? whoRaw : whoCleanCandidate
      let text = textNode.map { V2exHtmlUtils.collapseSpaces(HtmlDom.plainText($0)) } ?? ""
      replyStrip = ReplyStripMetaDTO(
        targetReplyId: hrefMeta.targetReplyId,
        targetPage: hrefMeta.targetPage,
        who: whoClean,
        text: text,
        floor: floorNum
      )
      if parentId == nil { parentId = hrefMeta.targetReplyId }
    }

    // 2. replyQuote
    var replyQuote: ReplyQuoteNodeDTO?
    if let quoteNode = findFirstInList(preSearchRoots, excluding: excludedGroupSet, where: {
      (HtmlDom.hasTag($0, "div") || HtmlDom.hasTag($0, "blockquote")) && HtmlDom.hasClass($0, "reply-quote")
    }) {
      replyQuote = parseReplyQuoteNode(doc: doc, quoteNode: quoteNode)
      if parentId == nil, let qid = replyQuote?.replyId {
        parentId = qid
      }
    }

    // 3. replyToLabel
    var replyToLabel: ReplyToLabelDTO?
    if let replyToNode = findFirstInList(preSearchRoots, excluding: excludedGroupSet, where: {
      HtmlDom.hasTag($0, "div") && HtmlDom.hasClass($0, "reply-to")
    }) {
      let linkNode = HtmlDom.findFirst(replyToNode) {
        HtmlDom.hasTag($0, "a") && V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr($0, "href")).targetReplyId != nil
      }
      let hrefMeta = V2exHtmlUtils.parseReplyLinkHref(linkNode.flatMap { HtmlDom.attr($0, "href") })
      let text = V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(replyToNode))
      let floorNum = V2exHtmlUtils.extractFloorNumber(from: text)
      if !text.isEmpty {
        replyToLabel = ReplyToLabelDTO(
          targetReplyId: hrefMeta.targetReplyId,
          targetPage: hrefMeta.targetPage,
          text: text,
          floor: floorNum
        )
        if parentId == nil { parentId = hrefMeta.targetReplyId }
      }
    }

    // 4. Header scope (preContentNodes excluding reply-quote / reply-to / reply-strip / reply-group)
    var headerExcluded = excludedGroupSet
    for node in preContentNodes {
      let cls = HtmlDom.attr(node, "class")
      if ((HtmlDom.hasTag(node, "div") || HtmlDom.hasTag(node, "blockquote")) && HtmlDom.hasClassToken(cls, "reply-quote"))
          || (HtmlDom.hasTag(node, "div") && HtmlDom.hasClassToken(cls, "reply-to"))
          || (HtmlDom.hasTag(node, "a") && HtmlDom.hasClassToken(cls, "reply-strip")) {
        headerExcluded.insert(node)
      }
    }
    let headerNodes = preContentNodes.filter { node in
      !isInsideExcluded(node, ancestorLimit: replyNode, excluded: headerExcluded)
    }

    let headerChips = parseChipRefs(in: headerNodes)
    let replyChip = headerChips.first
    if parentId == nil, let chipTarget = replyChip?.targetReplyId {
      parentId = chipTarget
    }

    var replyLineTo: ReplyChipRefDTO?
    if let lineToNode = headerNodes.first(where: { HtmlDom.hasTag($0, "a") && HtmlDom.hasClass($0, "reply-line-to") }) {
      let hrefMeta = V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr(lineToNode, "href"))
      let label = V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(lineToNode))
      let floorNum = V2exHtmlUtils.extractFloorNumber(from: label)
      if let targetId = hrefMeta.targetReplyId ?? parentId {
        replyLineTo = ReplyChipRefDTO(
          targetReplyId: targetId,
          targetPage: hrefMeta.targetPage,
          label: label.isEmpty ? "#\(floorNum ?? targetId)" : label,
          floor: floorNum
        )
        if parentId == nil { parentId = targetId }
      }
    }

    // answeredBy in postContentNodes
    var answeredBy: [ReplyChipRefDTO]?
    if let answeredNode = postContentNodes.first(where: {
      HtmlDom.hasTag($0, "div") && HtmlDom.hasClass($0, "reply-answered")
    }) {
      let answeredChips = parseChipRefs(in: HtmlDom.findAll(answeredNode) { _ in true })
      if !answeredChips.isEmpty {
        answeredBy = answeredChips
      }
    }

    // avatar & memberId
    var avatar: String?
    if let avatarImg = headerNodes.first(where: { HtmlDom.hasTag($0, "img") && HtmlDom.hasClass($0, "avatar") }) {
      avatar = V2exHtmlUtils.normalizeAvatarUrl(HtmlDom.attr(avatarImg, "data-src") ?? HtmlDom.attr(avatarImg, "src"))
      if memberId == nil, let uid = HtmlDom.attr(avatarImg, "data-uid").flatMap(Int.init), uid > 0 {
        memberId = uid
      }
    }

    // username
    var username = "未知用户"
    if let strongMember = headerNodes.first(where: { node in
      HtmlDom.hasTag(node, "a")
        && (node.pointee.parent.map { HtmlDom.hasTag($0, "strong") } ?? false)
        && V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr(node, "href")) != nil
    }), let parsedName = V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr(strongMember, "href")) {
      username = parsedName
    } else if let anyMember = headerNodes.first(where: {
      HtmlDom.hasTag($0, "a") && V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr($0, "href")) != nil
    }), let parsedName = V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr(anyMember, "href")) {
      username = parsedName
    }

    // isPro
    let isPro = headerNodes.contains { node in
      let cls = HtmlDom.attr(node, "class")
      if let cls {
        let tokens = cls.split(whereSeparator: { $0.isWhitespace }).map { $0.lowercased() }
        if tokens.contains("badge-pro") || tokens.contains("badge_pro") || (tokens.contains("badge") && tokens.contains("pro")) {
          return true
        }
      }
      return HtmlDom.hasTag(node, "span") && HtmlDom.plainText(node).caseInsensitiveCompare("PRO") == .orderedSame
    }

    // ago / created
    var created = 0
    var createdText: String?
    if let agoNode = headerNodes.first(where: { HtmlDom.hasTag($0, "span") && HtmlDom.hasClass($0, "ago") }) {
      created = V2exHtmlUtils.parseV2exTimestamp(HtmlDom.attr(agoNode, "title"))
      let text = HtmlDom.plainText(agoNode)
      if !text.isEmpty { createdText = text }
    }

    // floor
    var floor: Int?
    if let noNode = headerNodes.first(where: { HtmlDom.hasTag($0, "span") && HtmlDom.hasClass($0, "no") }),
       let parsedFloor = Int(HtmlDom.plainText(noNode)), parsedFloor > 0 {
      floor = parsedFloor
    }

    // thanked & thanks
    let thanked = headerNodes.contains { HtmlDom.hasClass($0, "thanked") }
    var thanks: Int?
    if let thanksSpan = headerNodes.first(where: {
      HtmlDom.hasTag($0, "span") && HtmlDom.hasClass($0, "small") && HtmlDom.hasClass($0, "fade")
    }) {
      thanks = V2exHtmlUtils.extractFirstPositiveInt(from: HtmlDom.plainText(thanksSpan))
    }

    let isTreeStraight = preContentNodes.contains { HtmlDom.hasClass($0, "reply-tree-straight") }
    var treeMoreLabel: String?
    if let moreBtn = postContentNodes.first(where: { HtmlDom.hasTag($0, "button") && HtmlDom.hasClass($0, "reply-tree-more") }) {
      let label = V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(moreBtn))
      if !label.isEmpty { treeMoreLabel = label }
    }

    return ReplyDTO(
      id: id,
      content: content,
      contentRendered: contentRendered.isEmpty ? nil : contentRendered,
      created: created,
      createdText: createdText,
      floor: floor,
      thanks: thanks,
      thanked: thanked,
      member: TopicMemberDTO(
        id: memberId,
        username: username,
        avatar: avatar,
        isPro: isPro ? true : nil
      ),
      parentId: parentId,
      threadDepth: threadDepth,
      threadGroupRootId: nil,
      threadGroupOrphan: nil,
      isTreeStraight: isTreeStraight ? true : nil,
      treeMoreLabel: treeMoreLabel,
      replyStrip: replyStrip,
      replyChip: replyChip,
      replyLineTo: replyLineTo,
      answeredBy: answeredBy,
      replyQuote: replyQuote,
      replyToLabel: replyToLabel,
      contentWithoutReplyAt: contentWithoutReplyAt,
      contentRenderedWithoutReplyAt: contentRenderedWithoutReplyAt
    )
  }

  private static func parseReplyQuoteNode(doc: htmlDocPtr, quoteNode: xmlNodePtr) -> ReplyQuoteNodeDTO? {
    var excluded = Set<xmlNodePtr>()
    var collapsedParent: ReplyQuoteNodeDTO?
    var crossPageParent: ReplyCrossPageParentDTO?

    if let detailsNode = findFirstExcluding(quoteNode, excluding: excluded, where: {
      HtmlDom.hasTag($0, "details") && HtmlDom.hasClass($0, "reply-quote-up")
    }) {
      if let nestedQuote = HtmlDom.findFirst(detailsNode, where: {
        (HtmlDom.hasTag($0, "div") || HtmlDom.hasTag($0, "blockquote")) && HtmlDom.hasClass($0, "reply-quote")
      }) {
        collapsedParent = parseReplyQuoteNode(doc: doc, quoteNode: nestedQuote)
      }
      excluded.insert(detailsNode)
    } else if let crossLink = findFirstExcluding(quoteNode, excluding: excluded, where: {
      HtmlDom.hasTag($0, "a") && HtmlDom.hasClass($0, "reply-quote-up")
    }) {
      let hrefMeta = V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr(crossLink, "href"))
      let label = V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(crossLink))
      crossPageParent = ReplyCrossPageParentDTO(
        label: label.isEmpty ? "查看更早的上文" : label,
        replyId: hrefMeta.targetReplyId,
        page: hrefMeta.targetPage
      )
      excluded.insert(crossLink)
    }

    if let directNestedQuote = findFirstExcluding(quoteNode, excluding: excluded, where: {
      $0 != quoteNode
        && (HtmlDom.hasTag($0, "div") || HtmlDom.hasTag($0, "blockquote"))
        && HtmlDom.hasClass($0, "reply-quote")
    }) {
      if collapsedParent == nil {
        collapsedParent = parseReplyQuoteNode(doc: doc, quoteNode: directNestedQuote)
      }
      excluded.insert(directNestedQuote)
    }

    let headNode = findFirstExcluding(quoteNode, excluding: excluded) {
      (HtmlDom.hasTag($0, "div") || HtmlDom.hasTag($0, "header") || HtmlDom.hasTag($0, "p") || HtmlDom.hasTag($0, "span"))
        && HtmlDom.hasClass($0, "reply-quote-head")
    }
    let textNode = findFirstExcluding(quoteNode, excluding: excluded) {
      (HtmlDom.hasTag($0, "div") || HtmlDom.hasTag($0, "p") || HtmlDom.hasTag($0, "span"))
        && HtmlDom.hasClass($0, "reply-quote-text")
    }

    let headScopeNodes: [xmlNodePtr]
    if let headNode {
      headScopeNodes = [headNode]
    } else if let textNode {
      headScopeNodes = collectChildrenBefore(target: textNode, inside: quoteNode).filter { !excluded.contains($0) }
    } else {
      headScopeNodes = collectChildren(of: quoteNode).filter { !excluded.contains($0) }
    }

    let username = extractQuotedUsername(from: headScopeNodes)

    var floor: Int?
    if let noNode = findFirstInList(headScopeNodes, excluding: excluded, where: {
      HtmlDom.hasClass($0, "reply-quote-no")
    }) {
      floor = V2exHtmlUtils.extractFirstPositiveInt(from: HtmlDom.plainText(noNode))
    } else {
      let headText = HtmlDom.plainText(ofNodeList: headScopeNodes)
      floor = V2exHtmlUtils.extractFloorNumber(from: headText)
    }

    var replyLinkHref: String?
    if let linkNode = findFirstInList(headScopeNodes, excluding: excluded, where: {
      HtmlDom.hasTag($0, "a") && V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr($0, "href")).targetReplyId != nil
    }) {
      replyLinkHref = HtmlDom.attr(linkNode, "href")
    }
    let linkMeta = V2exHtmlUtils.parseReplyLinkHref(replyLinkHref)

    var timeText: String?
    if let timeNode = findFirstInList(headScopeNodes, excluding: excluded, where: {
      HtmlDom.hasTag($0, "span") && HtmlDom.hasClass($0, "reply-quote-time")
    }) {
      let t = HtmlDom.plainText(timeNode)
      if !t.isEmpty { timeText = t }
    }

    let contentRendered: String
    let content: String
    if let textNode {
      contentRendered = HtmlDom.innerHtml(doc, textNode)
      content = HtmlDom.plainText(textNode)
    } else {
      var bodyExcluded = excluded
      if let headNode { bodyExcluded.insert(headNode) }
      let bodyChildren = collectChildren(of: quoteNode).filter { !bodyExcluded.contains($0) }
      contentRendered = bodyChildren.map { nodeOuterHtml(doc, $0) }.joined().trimmingCharacters(in: .whitespacesAndNewlines)
      content = HtmlDom.plainText(ofNodeList: bodyChildren)
    }

    if username.isEmpty && content.isEmpty && contentRendered.isEmpty {
      return nil
    }

    return ReplyQuoteNodeDTO(
      replyId: linkMeta.targetReplyId,
      page: linkMeta.targetPage,
      username: username,
      floor: floor,
      timeText: timeText,
      content: content,
      contentRendered: contentRendered.isEmpty ? nil : contentRendered,
      collapsedParent: collapsedParent,
      crossPageParent: crossPageParent
    )
  }

  private static func extractQuotedUsername(from scopeNodes: [xmlNodePtr]) -> String {
    if let memberLink = findFirstInList(scopeNodes, excluding: [], where: {
      HtmlDom.hasTag($0, "a") && V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr($0, "href")) != nil
    }) {
      let inner = HtmlDom.plainText(memberLink)
      if !inner.isEmpty { return inner }
      if let slug = V2exHtmlUtils.parseMemberUsername(fromHref: HtmlDom.attr(memberLink, "href")) {
        let decoded = slug.removingPercentEncoding?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let decoded, !decoded.isEmpty { return decoded }
        if !slug.isEmpty { return slug }
      }
    }

    if let darkLink = findFirstInList(scopeNodes, excluding: [], where: {
      HtmlDom.hasTag($0, "a") && HtmlDom.hasClass($0, "dark")
    }) {
      let text = HtmlDom.plainText(darkLink)
      if !text.isEmpty { return text }
    }

    if let strong = findFirstInList(scopeNodes, excluding: [], where: { HtmlDom.hasTag($0, "strong") }) {
      let text = HtmlDom.plainText(strong)
      if !text.isEmpty { return text }
    }

    let anchors = findAllInList(scopeNodes) { HtmlDom.hasTag($0, "a") }
    for anchor in anchors {
      if HtmlDom.hasClass(anchor, "reply-quote-no") || HtmlDom.hasClass(anchor, "reply-quote-up") {
        continue
      }
      let text = HtmlDom.plainText(anchor)
      if !text.isEmpty, V2exHtmlUtils.firstCapture(onlyFloorRegex, in: text, group: 0) == nil {
        return text
      }
    }

    var fallbackOut = ""
    for node in scopeNodes {
      appendQuotedFallbackText(node, into: &fallbackOut)
    }
    let cleaned = V2exHtmlUtils.collapseSpaces(
      fallbackOut
        .replacingOccurrences(of: "“", with: " ")
        .replacingOccurrences(of: "”", with: " ")
        .replacingOccurrences(of: "\"", with: " ")
    )
    return cleaned.isEmpty ? "未知用户" : cleaned
  }

  private static func appendQuotedFallbackText(_ node: xmlNodePtr, into out: inout String) {
    let type = node.pointee.type
    if type == XML_TEXT_NODE || type == XML_CDATA_SECTION_NODE {
      if let ptr = node.pointee.content {
        out.append(String(cString: ptr).replacingOccurrences(of: "\u{00A0}", with: " "))
      }
      return
    }
    guard type == XML_ELEMENT_NODE else { return }
    let cls = HtmlDom.attr(node, "class")
    if HtmlDom.hasClassToken(cls, "reply-quote-mark")
        || HtmlDom.hasClassToken(cls, "reply-quote-no")
        || HtmlDom.hasClassToken(cls, "reply-quote-time")
        || HtmlDom.hasClassToken(cls, "reply-quote-up") {
      out.append(" ")
      return
    }
    var child = node.pointee.children
    while let current = child {
      appendQuotedFallbackText(current, into: &out)
      child = current.pointee.next
    }
  }

  private static func parseChipRefs(in nodes: [xmlNodePtr]) -> [ReplyChipRefDTO] {
    var chips: [ReplyChipRefDTO] = []
    for node in nodes {
      guard HtmlDom.hasTag(node, "a") && HtmlDom.hasClass(node, "reply-chip") else { continue }
      let label = V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(node))
      let previewId = HtmlDom.attr(node, "data-reply-preview").flatMap(Int.init).flatMap { $0 > 0 ? $0 : nil }
      let hrefMeta = V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr(node, "href"))
      guard let targetReplyId = previewId ?? hrefMeta.targetReplyId else { continue }
      let floor = V2exHtmlUtils.extractFloorNumber(from: label)
      chips.append(
        ReplyChipRefDTO(
          targetReplyId: targetReplyId,
          targetPage: hrefMeta.targetPage,
          label: label.isEmpty ? "#\(floor ?? targetReplyId)" : label,
          floor: floor
        )
      )
    }
    return chips
  }

  // MARK: - Action State

  private static func parseActionState(
    root: xmlNodePtr,
    rawHtml: String,
    doc: LibxmlDocument,
    topicId: Int,
    replies: [ReplyDTO],
    supplements: [TopicSupplementDTO]
  ) -> TopicActionStateDTO {
    let once = V2exHtmlUtils.parseOnce(rawHtml: rawHtml, doc: doc)
    let isCollected = V2exHtmlUtils.firstCapture(unfavoriteTopicRegex, in: rawHtml, group: 0) != nil

    var isThanked = HtmlDom.findFirst(root, where: { HtmlDom.hasClass($0, "topic_thanked") }) != nil
    if !isThanked, let thankDiv = HtmlDom.findFirst(root, where: {
      HtmlDom.hasTag($0, "div") && HtmlDom.attr($0, "id")?.caseInsensitiveCompare("topic_thank") == .orderedSame
    }) {
      let text = HtmlDom.plainText(thankDiv)
      isThanked = V2exHtmlUtils.firstCapture(topicThankedTextRegex, in: text, group: 0) != nil
    }

    var thankedReplyIds: [Int] = []
    var replyThanksMap: [String: Int] = [:]
    for reply in replies {
      if reply.thanked {
        thankedReplyIds.append(reply.id)
      }
      if let thanks = reply.thanks, thanks > 0 {
        replyThanksMap[String(reply.id)] = thanks
      }
    }

    let appendPattern = try! NSRegularExpression(
      pattern: "href=[\"'](?:https?://[^\"']+)?/append/topic/\(topicId)(?:[?\"'#]|[\"'])",
      options: .caseInsensitive
    )
    let canAppend = topicId > 0 && V2exHtmlUtils.firstCapture(appendPattern, in: rawHtml, group: 0) != nil

    return TopicActionStateDTO(
      once: once,
      isCollected: isCollected,
      isThanked: isThanked,
      thankedReplyIds: thankedReplyIds,
      replyThanksMap: replyThanksMap,
      supplements: supplements,
      canAppend: canAppend
    )
  }

  // MARK: - Traversal Helpers

  private enum WalkAction {
    case `continue`
    case skipChildren
    case stop
  }

  private static func walkElements(_ root: xmlNodePtr, visitor: (xmlNodePtr) -> WalkAction) {
    var stack: [xmlNodePtr] = [root]
    while let node = stack.popLast() {
      if HtmlDom.isElement(node) {
        let action = visitor(node)
        switch action {
        case .stop:
          return
        case .skipChildren:
          continue
        case .continue:
          break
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
  }

  private static func extractReplyId(from node: xmlNodePtr) -> Int? {
    guard let idAttr = HtmlDom.attr(node, "id"),
          let numStr = V2exHtmlUtils.firstCapture(replyIdAttrRegex, in: idAttr),
          let num = Int(numStr), num > 0 else {
      return nil
    }
    return num
  }

  private static func isReplyElement(_ node: xmlNodePtr) -> Bool {
    HtmlDom.hasTag(node, "div") && extractReplyId(from: node) != nil
  }

  private static func findDirectNestedReplyGroups(in replyNode: xmlNodePtr) -> [xmlNodePtr] {
    var groups: [xmlNodePtr] = []
    walkElements(replyNode) { node in
      if node == replyNode { return .continue }
      if HtmlDom.hasTag(node, "div") && HtmlDom.hasClass(node, "reply-group") {
        groups.append(node)
        return .skipChildren
      }
      return .continue
    }
    return groups
  }

  private static func findFirstExcluding(
    _ root: xmlNodePtr,
    excluding: Set<xmlNodePtr>,
    where predicate: (xmlNodePtr) -> Bool
  ) -> xmlNodePtr? {
    var found: xmlNodePtr?
    walkElements(root) { node in
      if excluding.contains(node) { return .skipChildren }
      if predicate(node) {
        found = node
        return .stop
      }
      return .continue
    }
    return found
  }

  private static func findFirstInList(
    _ roots: [xmlNodePtr],
    excluding: Set<xmlNodePtr>,
    where predicate: (xmlNodePtr) -> Bool
  ) -> xmlNodePtr? {
    for root in roots {
      if excluding.contains(root) { continue }
      if HtmlDom.isElement(root) && predicate(root) {
        return root
      }
      if let found = findFirstExcluding(root, excluding: excluding, where: predicate) {
        return found
      }
    }
    return nil
  }

  private static func findAllInList(
    _ roots: [xmlNodePtr],
    where predicate: (xmlNodePtr) -> Bool
  ) -> [xmlNodePtr] {
    var results: [xmlNodePtr] = []
    for root in roots {
      if HtmlDom.isElement(root) && predicate(root) {
        results.append(root)
      }
      results.append(contentsOf: HtmlDom.findAll(root, where: predicate))
    }
    return results
  }

  private static func isInsideExcluded(
    _ node: xmlNodePtr,
    ancestorLimit: xmlNodePtr,
    excluded: Set<xmlNodePtr>
  ) -> Bool {
    var current: xmlNodePtr? = node
    while let cur = current {
      if excluded.contains(cur) { return true }
      if cur == ancestorLimit { break }
      current = cur.pointee.parent
    }
    return false
  }

  private static func collectChildren(of parent: xmlNodePtr) -> [xmlNodePtr] {
    var out: [xmlNodePtr] = []
    var child = parent.pointee.children
    while let cur = child {
      out.append(cur)
      child = cur.pointee.next
    }
    return out
  }

  private static func collectChildrenBefore(target: xmlNodePtr, inside parent: xmlNodePtr) -> [xmlNodePtr] {
    var out: [xmlNodePtr] = []
    var child = parent.pointee.children
    while let cur = child {
      if cur == target { break }
      out.append(cur)
      child = cur.pointee.next
    }
    return out
  }

  private static func nodeOuterHtml(_ doc: htmlDocPtr, _ node: xmlNodePtr) -> String {
    HtmlDom.outerHtml(doc, node)
  }
}
