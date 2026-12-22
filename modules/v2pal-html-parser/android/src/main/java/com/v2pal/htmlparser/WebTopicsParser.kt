package com.v2pal.htmlparser

import org.jsoup.nodes.Element

internal object WebTopicsParser {
  private val fromClassRegex = Regex("\\bfrom_(\\d+)\\b", RegexOption.IGNORE_CASE)
  private val topicHrefRegex = Regex("^/t/(\\d+)(?:#reply(\\d+))?$", RegexOption.IGNORE_CASE)
  private val lastReplyRegex = Regex("(?:最后回复来自|last reply from)\\s*([\\s\\S]+)$", RegexOption.IGNORE_CASE)

  fun parseToJson(
    html: String,
    page: Int,
    defaultNodeName: String?,
    defaultNodeTitle: String?,
  ): String {
    val result = parse(
      html = html,
      page = page,
      defaultNodeName = defaultNodeName,
      defaultNodeTitle = defaultNodeTitle,
    )
    return V2exHtmlUtils.encodePaginatedTopicsJson(result)
  }

  fun parse(
    html: String,
    page: Int,
    defaultNodeName: String?,
    defaultNodeTitle: String?,
  ): PaginatedTopicsDTO {
    val blacklist = V2exHtmlUtils.parseWebBlacklist(html)
    val blockedSet = blacklist.blockedMemberIds.toHashSet()
    val ignoredSet = blacklist.ignoredTopicIds.toHashSet()

    val doc = HtmlDom.parseDocument(html)
    val root = doc?.body() ?: doc
    if (root == null) {
      return PaginatedTopicsDTO(items = emptyList(), page = page, hasMore = false, source = "web")
    }

    val items = ArrayList<TopicSummaryDTO>()
    val seen = HashSet<Int>()

    val cells = HtmlDom.findAll(root) { node ->
      if (!HtmlDom.hasTag(node, "div")) return@findAll false
      val cls = HtmlDom.attr(node, "class") ?: return@findAll false
      if (!HtmlDom.hasClassToken(cls, "cell")) return@findAll false
      HtmlDom.hasClassToken(cls, "item") || V2exHtmlUtils.firstCapture(fromClassRegex, cls) != null
    }

    for (cell in cells) {
      val cellClass = HtmlDom.attr(cell, "class") ?: ""
      val isPinned = HtmlDom.hasClassToken(cellClass, "item-pinned")
      val memberId = V2exHtmlUtils.firstCapture(fromClassRegex, cellClass)
        ?.toIntOrNull()
        ?.takeIf { it > 0 }

      val itemTitleSpan = findCellElement(cell) {
        HtmlDom.hasTag(it, "span") && HtmlDom.hasClass(it, "item_title")
      } ?: continue

      val titleAnchor = HtmlDom.findFirst(itemTitleSpan) { node ->
        if (!HtmlDom.hasTag(node, "a")) return@findFirst false
        val href = HtmlDom.attr(node, "href") ?: ""
        V2exHtmlUtils.firstCapture(topicHrefRegex, href) != null
      } ?: continue

      val titleHref = HtmlDom.attr(titleAnchor, "href") ?: continue
      val id = V2exHtmlUtils.firstCapture(topicHrefRegex, titleHref, group = 1)
        ?.toIntOrNull()
        ?.takeIf { it > 0 } ?: continue

      if (!seen.add(id)) continue

      if (blacklist.hasBlacklistMarker) {
        if (ignoredSet.contains(id)) continue
        if (memberId != null && blockedSet.contains(memberId)) continue
      }

      val title = HtmlDom.plainText(titleAnchor)
      val repliesFromHash = V2exHtmlUtils.firstCapture(topicHrefRegex, titleHref, group = 2)
        ?.toIntOrNull() ?: 0

      var replies = repliesFromHash
      val countLink = findCellElement(cell) {
        HtmlDom.hasTag(it, "a") &&
          (HtmlDom.hasClass(it, "count_livid") || HtmlDom.hasClass(it, "count_orange"))
      }
      if (countLink != null) {
        val parsedCount = HtmlDom.plainText(countLink).toIntOrNull()
        if (parsedCount != null) {
          replies = parsedCount
        }
      }

      val avatarImg = findCellElement(cell) {
        HtmlDom.hasTag(it, "img") && HtmlDom.hasClass(it, "avatar")
      }
      val avatar = V2exHtmlUtils.normalizeAvatarUrl(
        avatarImg?.let { HtmlDom.attr(it, "data-src") ?: HtmlDom.attr(it, "src") },
      )

      var username: String? = null
      val strongMember = findCellElement(cell) { node ->
        HtmlDom.hasTag(node, "a") &&
          (node.parent()?.let { HtmlDom.hasTag(it, "strong") } == true) &&
          V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(node, "href")) != null
      }
      if (strongMember != null) {
        username = V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(strongMember, "href"))
      } else {
        val anyMember = findCellElement(cell) { node ->
          HtmlDom.hasTag(node, "a") &&
            V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(node, "href")) != null
        }
        if (anyMember != null) {
          username = V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(anyMember, "href"))
        }
      }

      val proBadge = findCellElement(cell) { V2exHtmlUtils.isProBadge(it, allowPlainSpan = false) }

      var nodeName = defaultNodeName
      var nodeTitle = defaultNodeTitle ?: defaultNodeName
      val nodeAnchor = findCellElement(cell) {
        HtmlDom.hasTag(it, "a") &&
          HtmlDom.hasClass(it, "node") &&
          V2exHtmlUtils.parseNodeName(HtmlDom.attr(it, "href")) != null
      }
      if (nodeAnchor != null) {
        nodeName = V2exHtmlUtils.parseNodeName(HtmlDom.attr(nodeAnchor, "href"))
        val text = HtmlDom.plainText(nodeAnchor)
        nodeTitle = if (text.isNotEmpty()) text else nodeName
      }

      var lastReplyBy: String? = null
      val topicInfoSpan = findCellElement(cell) {
        HtmlDom.hasTag(it, "span") && HtmlDom.hasClass(it, "topic_info")
      }
      if (topicInfoSpan != null) {
        val infoText = HtmlDom.plainText(topicInfoSpan)
        if (V2exHtmlUtils.firstCapture(lastReplyRegex, infoText, group = 0) != null) {
          val strongs = HtmlDom.findAll(topicInfoSpan) { HtmlDom.hasTag(it, "strong") }
          val lastStrong = strongs.lastOrNull()
          val memberLink = if (lastStrong != null) {
            HtmlDom.findFirst(lastStrong) {
              HtmlDom.hasTag(it, "a") &&
                V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(it, "href")) != null
            }
          } else {
            null
          }
          if (memberLink != null) {
            lastReplyBy = V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(memberLink, "href"))
          }
        }
      }

      var created = 0L
      val timeSpan = findCellElement(cell) { node ->
        if (!HtmlDom.hasTag(node, "span")) return@findCellElement false
        val titleAttr = HtmlDom.attr(node, "title") ?: return@findCellElement false
        V2exHtmlUtils.parseV2exTimestamp(titleAttr) > 0L
      }
      if (timeSpan != null) {
        created = V2exHtmlUtils.parseV2exTimestamp(HtmlDom.attr(timeSpan, "title"))
      }

      val memberDto = username?.let {
        TopicMemberDTO(
          id = memberId, username = it, avatar = avatar,
          isPro = if (proBadge != null) true else null, proTier = V2exHtmlUtils.proTier(proBadge),
        )
      }
      val nodeDto = nodeName?.let {
        TopicNodeDTO(
          name = it,
          title = if (!nodeTitle.isNullOrEmpty()) nodeTitle else it,
          avatar = null,
        )
      }

      items.add(
        TopicSummaryDTO(
          id = id,
          title = title,
          content = null,
          contentRendered = null,
          url = null,
          replies = replies,
          created = created,
          lastModified = null,
          lastTouched = if (created > 0L) created else null,
          lastReplyBy = lastReplyBy,
          member = memberDto,
          node = nodeDto,
          isPinned = if (isPinned) true else null,
        ),
      )
    }

    val nextPagePattern = Regex("[?&]p=${page + 1}(?:[\"'&]|\\b)", RegexOption.IGNORE_CASE)
    val hasMore = items.isNotEmpty() && V2exHtmlUtils.firstCapture(nextPagePattern, html, group = 0) != null

    return PaginatedTopicsDTO(
      items = items,
      page = page,
      hasMore = hasMore,
      source = "web",
    )
  }

  private inline fun findCellElement(cell: Element, predicate: (Element) -> Boolean): Element? {
    val stack = ArrayDeque<Element>()
    val cellChildren = cell.children()
    for (i in cellChildren.size - 1 downTo 0) {
      stack.addLast(cellChildren[i])
    }
    while (stack.isNotEmpty()) {
      val node = stack.removeLast()
      if (HtmlDom.hasTag(node, "div") && HtmlDom.hasClass(node, "inner")) {
        continue
      }
      if (predicate(node)) {
        return node
      }
      val children = node.children()
      for (i in children.size - 1 downTo 0) {
        stack.addLast(children[i])
      }
    }
    return null
  }
}
