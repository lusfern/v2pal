package com.v2pal.htmlparser

import org.jsoup.nodes.Element
import org.jsoup.nodes.Node
import org.jsoup.nodes.TextNode

internal object TopicPageParser {
  private val templatePreviewRegex = Regex(
    "<template\\b[^>]*\\bid=[\"']reply-preview-(\\d+)[\"'][^>]*>([\\s\\S]*?)</template>",
    RegexOption.IGNORE_CASE,
  )
  private val fromClassRegex = Regex("\\bfrom_(\\d+)\\b", RegexOption.IGNORE_CASE)
  private val replyIdAttrRegex = Regex("^r_(\\d+)$", RegexOption.IGNORE_CASE)
  private val supplementTimestampRegex = Regex(
    "\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}:\\d{2}\\s*(?:[+-]\\d{2}:?\\d{2}|Z)",
  )
  private val detailReplyCountRegex = Regex(
    "(\\d+)\\s*(?:条回复|repl(?:y|ies))",
    RegexOption.IGNORE_CASE,
  )
  private val imgTagRegex = Regex("<img\\b", RegexOption.IGNORE_CASE)
  private val unfavoriteTopicRegex = Regex("/unfavorite/topic/\\d+", RegexOption.IGNORE_CASE)
  private val topicThankedTextRegex = Regex("(?:感谢已发送|thanked)", RegexOption.IGNORE_CASE)
  private val quoteStripTailRegex = Regex("\\s*#\\d+.*$")
  private val onlyFloorRegex = Regex("^#\\d+$")
  private val canonicalPattern = Regex("/t/(\\d+)(?:[/?#]|$)", RegexOption.IGNORE_CASE)

  fun parseToJson(html: String, topicId: Int, page: Int): String {
    val payload = parse(html = html, topicId = topicId, page = page)
    return V2exHtmlUtils.encodeTopicPageJson(payload)
  }

  fun parse(html: String, topicId: Int, page: Int): TopicPagePayloadDTO {
    val blacklist = V2exHtmlUtils.parseWebBlacklist(html)
    val doc = HtmlDom.parseDocument(html)
    val root = doc?.root()
    if (doc == null || root == null) {
      return TopicPagePayloadDTO(
        detail = null,
        replies = PaginatedRepliesDTO(
          items = emptyList(),
          page = page,
          hasMore = false,
          source = "web",
          replyThreadStyle = null,
          replyPreviews = null,
          replyParentFieldName = null,
        ),
        actionState = TopicActionStateDTO(
          once = null,
          isCollected = false,
          isThanked = false,
          thankedReplyIds = emptyList(),
          replyThanksMap = emptyMap(),
          supplements = emptyList(),
          canAppend = false,
        ),
        blacklist = blacklist,
      )
    }

    val supplements = parseSupplements(root)
    val detail = parseTopicDetail(root = root, topicId = topicId, supplements = supplements)
    val replies = parseTopicReplies(root = root, rawHtml = html, page = page)
    val actionState = parseActionState(
      root = root,
      rawHtml = html,
      topicId = topicId,
      replies = replies.items,
      supplements = supplements,
    )

    return TopicPagePayloadDTO(
      detail = detail,
      replies = replies,
      actionState = actionState,
      blacklist = blacklist,
    )
  }

  // MARK: - Supplements

  private fun parseSupplements(root: Element): List<TopicSupplementDTO> {
    val supplements = ArrayList<TopicSupplementDTO>()

    HtmlDom.walkElements(root) { node ->
      if (isReplyElement(node)) {
        return@walkElements WalkAction.STOP
      }
      if (HtmlDom.hasTag(node, "div") && HtmlDom.hasClass(node, "subtle")) {
        val contentNode = HtmlDom.findFirst(node) {
          HtmlDom.hasTag(it, "div") && HtmlDom.hasClass(it, "topic_content")
        }
        if (contentNode != null) {
          val rendered = HtmlDom.innerHtml(contentNode)
          val content = HtmlDom.plainText(contentNode)
          val hasImg = V2exHtmlUtils.firstCapture(imgTagRegex, rendered, group = 0) != null
          if (content.isNotEmpty() || hasImg) {
            val beforeNodes = collectChildrenBefore(target = contentNode, parent = node)
            val headerText = HtmlDom.plainText(beforeNodes)
            val headerRaw = beforeNodes.joinToString("") { HtmlDom.outerHtml(it) }
            val timestamp =
              V2exHtmlUtils.firstCapture(supplementTimestampRegex, headerText, group = 0)
                ?: V2exHtmlUtils.firstCapture(supplementTimestampRegex, headerRaw, group = 0)
            val created = V2exHtmlUtils.parseV2exTimestamp(timestamp)
            var createdText: String? = null
            if (created == 0L) {
              val parts = headerText.split('·', limit = 2)
              if (parts.size > 1) {
                val candidate = parts[1].trim { it.isWhitespace() || it == '\u00A0' }
                if (candidate.isNotEmpty()) {
                  createdText = candidate
                }
              }
            }
            supplements.add(
              TopicSupplementDTO(
                id = supplements.size + 1,
                content = content,
                contentRendered = rendered,
                created = created,
                createdText = createdText,
              ),
            )
          }
        }
        return@walkElements WalkAction.SKIP_CHILDREN
      }
      WalkAction.CONTINUE
    }

    return supplements
  }

  // MARK: - Topic Detail

  private fun parseTopicDetail(
    root: Element,
    topicId: Int,
    supplements: List<TopicSupplementDTO>,
  ): TopicDetailDTO? {
    if (topicId <= 0) return null

    val canonicalLink = HtmlDom.findFirst(root) { node ->
      HtmlDom.hasTag(node, "link") &&
        HtmlDom.attr(node, "rel")?.equals("canonical", ignoreCase = true) == true &&
        HtmlDom.attr(node, "href") != null
    }
    val canonicalHref = canonicalLink?.let { HtmlDom.attr(it, "href") }
    if (canonicalHref != null) {
      val matchedId = V2exHtmlUtils.firstCapture(canonicalPattern, canonicalHref)?.toIntOrNull()
      if (matchedId == null || matchedId != topicId) {
        return null
      }
    }

    var headerNode: Element? = null
    var title = ""

    HtmlDom.walkElements(root) { node ->
      if (HtmlDom.hasTag(node, "div") && HtmlDom.hasClass(node, "header")) {
        val h1 = HtmlDom.findFirst(node) { HtmlDom.hasTag(it, "h1") }
        if (h1 != null) {
          val parsedTitle = HtmlDom.plainText(h1)
          if (parsedTitle.isNotEmpty()) {
            headerNode = node
            title = parsedTitle
            return@walkElements WalkAction.STOP
          }
        }
      }
      WalkAction.CONTINUE
    }

    val validHeader = headerNode ?: return null
    if (title.isEmpty()) return null

    var nodeName: String? = null
    var nodeTitle: String? = null
    val nodeLink = HtmlDom.findFirst(validHeader) {
      HtmlDom.hasTag(it, "a") && V2exHtmlUtils.parseNodeName(HtmlDom.attr(it, "href")) != null
    }
    if (nodeLink != null) {
      val rawName = V2exHtmlUtils.parseNodeName(HtmlDom.attr(nodeLink, "href"))
      if (rawName != null) {
        nodeName = V2exHtmlUtils.percentDecode(rawName)
        val parsedNodeTitle = HtmlDom.plainText(nodeLink)
        nodeTitle = if (parsedNodeTitle.isNotEmpty()) parsedNodeTitle else nodeName
      }
    }

    var username: String? = null
    val smallGray = HtmlDom.findFirst(validHeader) {
      HtmlDom.hasTag(it, "small") && HtmlDom.hasClass(it, "gray")
    }
    if (smallGray != null) {
      val memberLink = HtmlDom.findFirst(smallGray) {
        HtmlDom.hasTag(it, "a") && V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(it, "href")) != null
      }
      if (memberLink != null) {
        username = V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(memberLink, "href"))
      }
    }
    if (username == null) {
      val memberLink = HtmlDom.findFirst(validHeader) {
        HtmlDom.hasTag(it, "a") && V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(it, "href")) != null
      }
      if (memberLink != null) {
        username = V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(memberLink, "href"))
      }
    }

    val (avatar, _) = V2exHtmlUtils.extractAvatar(validHeader)
    val isPro = V2exHtmlUtils.isProBadgePresent(validHeader)

    var created = 0L
    val timeSpan = HtmlDom.findFirst(validHeader) { node ->
      if (!HtmlDom.hasTag(node, "span")) return@findFirst false
      val titleAttr = HtmlDom.attr(node, "title") ?: return@findFirst false
      V2exHtmlUtils.parseV2exTimestamp(titleAttr) > 0L
    }
    if (timeSpan != null) {
      created = V2exHtmlUtils.parseV2exTimestamp(HtmlDom.attr(timeSpan, "title"))
    }

    var contentRendered = ""
    var content = ""
    var repliesCount = 0
    var seenHeader = false
    var searchingBody = true

    HtmlDom.walkElements(root) { node ->
      if (node === validHeader) {
        seenHeader = true
        return@walkElements WalkAction.SKIP_CHILDREN
      }
      if (!seenHeader) return@walkElements WalkAction.CONTINUE

      if (searchingBody && HtmlDom.hasTag(node, "div")) {
        if (isReplyElement(node) || HtmlDom.hasClass(node, "subtle") || HtmlDom.hasClass(node, "topic_buttons")) {
          searchingBody = false
        } else if (HtmlDom.hasClass(node, "topic_content")) {
          contentRendered = HtmlDom.innerHtml(node)
          content = HtmlDom.plainText(node)
          searchingBody = false
          return@walkElements WalkAction.SKIP_CHILDREN
        }
      }

      if (repliesCount == 0 && HtmlDom.hasTag(node, "span") && HtmlDom.hasClass(node, "gray")) {
        val text = HtmlDom.plainText(node)
        val count = V2exHtmlUtils.firstCapture(detailReplyCountRegex, text)?.toIntOrNull()
        if (count != null) {
          repliesCount = count
        }
      }
      WalkAction.CONTINUE
    }

    val memberDto = username?.let {
      TopicMemberDTO(id = null, username = it, avatar = avatar, isPro = if (isPro) true else null)
    }
    val nodeDto = nodeName?.let {
      TopicNodeDTO(name = it, title = if (!nodeTitle.isNullOrEmpty()) nodeTitle else it, avatar = null)
    }

    return TopicDetailDTO(
      id = topicId,
      title = title,
      content = content,
      contentRendered = contentRendered.ifEmpty { null },
      url = "https://www.v2ex.com/t/$topicId",
      replies = repliesCount,
      created = created,
      member = memberDto,
      node = nodeDto,
      supplements = supplements.ifEmpty { null },
    )
  }

  // MARK: - Replies

  private fun parseTopicReplies(
    root: Element,
    rawHtml: String,
    page: Int,
  ): PaginatedRepliesDTO {
    val replyPreviews = parseReplyPreviews(rawHtml)

    var replyParentFieldName: String? = null
    val parentInput = HtmlDom.findFirst(root) {
      HtmlDom.hasTag(it, "input") &&
        HtmlDom.attr(it, "id")?.equals("reply_parent_id", ignoreCase = true) == true
    }
    if (parentInput != null) {
      val trimmed = HtmlDom.attr(parentInput, "name")?.trim { it.isWhitespace() || it == '\u00A0' }
      if (!trimmed.isNullOrEmpty()) {
        replyParentFieldName = trimmed
      }
    }

    val containerNode = HtmlDom.findFirst(root) {
      HtmlDom.hasTag(it, "div") && HtmlDom.hasClass(it, "reply-threads")
    }
    val scopeNode = containerNode ?: root
    val threadStyle = detectReplyThreadStyle(containerNode = containerNode, scopeNode = scopeNode)

    val items = ArrayList<ReplyDTO>()
    val seen = HashSet<Int>()
    var orphanSeq = 0

    HtmlDom.walkElements(scopeNode) { node ->
      if (!HtmlDom.hasTag(node, "div")) return@walkElements WalkAction.CONTINUE

      val replyId = extractReplyId(node)
      if (replyId != null) {
        if (seen.add(replyId)) {
          val groupNodes = findDirectNestedReplyGroups(node)
          val parentReply = parseSingleReplyBlock(id = replyId, replyNode = node, excludedGroups = groupNodes)
          items.add(parentReply)

          for (groupNode in groupNodes) {
            parseGroupChildren(
              groupNode = groupNode,
              rootId = replyId,
              isOrphan = false,
              seen = seen,
              out = items,
            )
          }
        }
        return@walkElements WalkAction.SKIP_CHILDREN
      }

      if (HtmlDom.hasClass(node, "reply-group")) {
        orphanSeq += 1
        val orphanRootId = -orphanSeq
        parseGroupChildren(
          groupNode = node,
          rootId = orphanRootId,
          isOrphan = true,
          seen = seen,
          out = items,
        )
        return@walkElements WalkAction.SKIP_CHILDREN
      }

      WalkAction.CONTINUE
    }

    val nextPagePattern = Regex("[?&]p=${page + 1}(?:[\"'&#]|\\b)", RegexOption.IGNORE_CASE)
    var maxPage = page
    val pageInputs = HtmlDom.findAll(root) {
      HtmlDom.hasTag(it, "input") && HtmlDom.hasClass(it, "page_input")
    }
    for (input in pageInputs) {
      val maxAttr = HtmlDom.attr(input, "max")?.toIntOrNull()
      if (maxAttr != null && maxAttr > maxPage) {
        maxPage = maxAttr
      }
    }
    val hasNextPageLink = V2exHtmlUtils.firstCapture(nextPagePattern, rawHtml, group = 0) != null
    val hasMore = items.isNotEmpty() && (hasNextPageLink || maxPage > page)

    return PaginatedRepliesDTO(
      items = items,
      page = page,
      hasMore = hasMore,
      source = "web",
      replyThreadStyle = threadStyle,
      replyPreviews = replyPreviews,
      replyParentFieldName = replyParentFieldName,
    )
  }

  private fun parseReplyPreviews(rawHtml: String): Map<String, ReplyPreviewDTO>? {
    if (!rawHtml.contains("reply-preview-", ignoreCase = true)) return null
    val matches = templatePreviewRegex.findAll(rawHtml).toList()
    if (matches.isEmpty()) return null

    val previews = LinkedHashMap<String, ReplyPreviewDTO>()
    for (match in matches) {
      val id = match.groupValues.getOrNull(1)?.toIntOrNull()?.takeIf { it > 0 } ?: continue
      val innerHtml = match.groupValues.getOrNull(2) ?: continue
      val fragRoot = HtmlDom.parseFragment("<div>$innerHtml</div>")

      var avatar: String? = null
      val img = HtmlDom.findFirst(fragRoot) { HtmlDom.hasTag(it, "img") }
      if (img != null) {
        avatar = V2exHtmlUtils.normalizeAvatarUrl(HtmlDom.attr(img, "src") ?: HtmlDom.attr(img, "data-src"))
      }

      var username = "未知用户"
      val memberLink = HtmlDom.findFirst(fragRoot) {
        HtmlDom.hasTag(it, "a") && V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(it, "href")) != null
      }
      if (memberLink != null) {
        val text = HtmlDom.plainText(memberLink)
        if (text.isNotEmpty()) {
          username = text
        } else {
          val slug = V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(memberLink, "href"))
          if (slug != null) {
            username = V2exHtmlUtils.percentDecode(slug)
          }
        }
      } else {
        val darkLink = HtmlDom.findFirst(fragRoot) {
          HtmlDom.hasTag(it, "a") && HtmlDom.hasClass(it, "dark")
        }
        if (darkLink != null) {
          val text = HtmlDom.plainText(darkLink)
          if (text.isNotEmpty()) username = text
        } else {
          val strong = HtmlDom.findFirst(fragRoot) { HtmlDom.hasTag(it, "strong") }
          if (strong != null) {
            val text = HtmlDom.plainText(strong)
            if (text.isNotEmpty()) username = text
          }
        }
      }

      val quoteNo = HtmlDom.findFirst(fragRoot) {
        (HtmlDom.hasTag(it, "span") || HtmlDom.hasTag(it, "a")) && HtmlDom.hasClass(it, "reply-quote-no")
      }
      val floor: Int? = if (quoteNo != null) {
        V2exHtmlUtils.extractFirstPositiveInt(HtmlDom.plainText(quoteNo))
      } else {
        val noSpan = HtmlDom.findFirst(fragRoot) {
          HtmlDom.hasTag(it, "span") && HtmlDom.hasClass(it, "no")
        }
        if (noSpan != null) {
          V2exHtmlUtils.extractFirstPositiveInt(HtmlDom.plainText(noSpan))
        } else {
          V2exHtmlUtils.extractFloorNumber(HtmlDom.plainText(fragRoot))
        }
      }

      var createdText: String? = null
      val ago = HtmlDom.findFirst(fragRoot) {
        HtmlDom.hasTag(it, "span") && HtmlDom.hasClass(it, "ago")
      }
      if (ago != null) {
        val text = HtmlDom.plainText(ago)
        if (text.isNotEmpty()) createdText = text
      }

      var contentRendered = ""
      var content = ""
      val contentNode = HtmlDom.findFirst(fragRoot) {
        HtmlDom.hasTag(it, "div") && HtmlDom.hasClass(it, "reply_content")
      }
      if (contentNode != null) {
        contentRendered = HtmlDom.innerHtml(contentNode)
        content = HtmlDom.plainText(contentNode)
      }

      previews[id.toString()] = ReplyPreviewDTO(
        id = id,
        username = username,
        avatar = avatar,
        floor = floor,
        createdText = createdText,
        content = content,
        contentRendered = contentRendered.ifEmpty { null },
      )
    }

    return previews.ifEmpty { null }
  }

  private fun detectReplyThreadStyle(containerNode: Element?, scopeNode: Element): String? {
    if (containerNode != null) {
      val cls = HtmlDom.attr(containerNode, "class")
      if (HtmlDom.hasClassToken(cls, "reply-threads-off")) return "off"
      if (HtmlDom.hasClassToken(cls, "reply-threads-a")) return "strip"
      if (HtmlDom.hasClassToken(cls, "reply-threads-b")) return "badge"
      if (HtmlDom.hasClassToken(cls, "reply-threads-c")) return "nested"
      if (HtmlDom.hasClassToken(cls, "reply-threads-d")) return "tree"
      if (HtmlDom.hasClassToken(cls, "reply-threads-f")) return "lines"
      if (HtmlDom.hasClassToken(cls, "reply-threads-e") || HtmlDom.hasClassToken(cls, "reply-threads-g")) {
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

    HtmlDom.walkElements(scopeNode) { node ->
      val cls = HtmlDom.attr(node, "class")
      if (!hasReplyGroup && HtmlDom.hasClassToken(cls, "reply-group")) hasReplyGroup = true
      if (!hasDataDepth && HtmlDom.attr(node, "data-depth")?.toIntOrNull() != null) hasDataDepth = true
      if (!hasReplyQuote && HtmlDom.hasClassToken(cls, "reply-quote")) hasReplyQuote = true
      if (!hasBadgeMarker) {
        if (HtmlDom.attr(node, "data-reply-preview")?.toIntOrNull() != null) {
          hasBadgeMarker = true
        } else if (HtmlDom.hasClassToken(cls, "reply-answered")) {
          hasBadgeMarker = true
        }
      }
      if (!hasLineTo && HtmlDom.hasClassToken(cls, "reply-line-to")) hasLineTo = true
      if (!hasDataParentId && HtmlDom.attr(node, "data-parent-id")?.toIntOrNull() != null) {
        hasDataParentId = true
      }
      if (!hasReplyStrip && HtmlDom.hasClassToken(cls, "reply-strip")) hasReplyStrip = true
      WalkAction.CONTINUE
    }

    if (hasReplyGroup) return "nested"
    if (hasDataDepth) return "tree"
    if (hasReplyQuote) return "quote"
    if (hasBadgeMarker) return "badge"
    if (hasLineTo) return "lines"
    if (hasDataParentId && !hasReplyStrip) return "lines"
    if (hasReplyStrip) return "strip"
    if (containerNode != null) return "off"
    return null
  }

  private fun parseGroupChildren(
    groupNode: Element,
    rootId: Int,
    isOrphan: Boolean,
    seen: MutableSet<Int>,
    out: MutableList<ReplyDTO>,
  ) {
    HtmlDom.walkElements(groupNode) { node ->
      if (!HtmlDom.hasTag(node, "div")) return@walkElements WalkAction.CONTINUE
      val childId = extractReplyId(node) ?: return@walkElements WalkAction.CONTINUE
      if (seen.add(childId)) {
        val parsed = parseSingleReplyBlock(id = childId, replyNode = node, excludedGroups = emptyList())
        parsed.threadGroupRootId = rootId
        parsed.threadGroupOrphan = if (isOrphan) true else null
        parsed.threadDepth = 1
        if (parsed.parentId == null && !isOrphan) {
          parsed.parentId = rootId
        }
        out.add(parsed)
      }
      WalkAction.SKIP_CHILDREN
    }
  }

  private fun parseSingleReplyBlock(
    id: Int,
    replyNode: Element,
    excludedGroups: List<Element>,
  ): ReplyDTO {
    val excludedGroupSet = HtmlDom.identitySetOf(excludedGroups)
    val clsAttr = HtmlDom.attr(replyNode, "class") ?: ""
    var memberId = V2exHtmlUtils.firstCapture(fromClassRegex, clsAttr)?.toIntOrNull()?.takeIf { it > 0 }

    var parentId = HtmlDom.attr(replyNode, "data-parent-id")?.toIntOrNull()?.takeIf { it > 0 }
    val rawDepth = HtmlDom.attr(replyNode, "data-depth")?.trim { it.isWhitespace() || it == '\u00A0' }
    val threadDepth = if (!rawDepth.isNullOrEmpty()) rawDepth.toIntOrNull() else null

    val contentNode = findFirstExcluding(replyNode, excludedGroupSet) {
      HtmlDom.hasTag(it, "div") && HtmlDom.hasClass(it, "reply_content")
    }
    val contentRendered = contentNode?.let { HtmlDom.innerHtml(it) } ?: ""
    val content = contentNode?.let { HtmlDom.plainText(it) } ?: ""
    val (contentWithoutReplyAt, contentRenderedWithoutReplyAt) =
      if (contentNode != null) {
        V2exHtmlUtils.stripReplyAtPrefix(contentNode, contentRendered)
      } else {
        null to null
      }

    // Partition pre-content & post-content nodes (excluding nested .reply-group)
    val preContentNodes = ArrayList<Element>()
    val postContentNodes = ArrayList<Element>()
    var seenContent = false

    HtmlDom.walkElements(replyNode) { node ->
      if (excludedGroupSet.contains(node)) return@walkElements WalkAction.SKIP_CHILDREN
      if (node === replyNode) return@walkElements WalkAction.CONTINUE
      if (contentNode != null && node === contentNode) {
        seenContent = true
        return@walkElements WalkAction.SKIP_CHILDREN
      }
      if (seenContent) {
        postContentNodes.add(node)
      } else {
        preContentNodes.add(node)
      }
      WalkAction.CONTINUE
    }

    val preSearchRoots = if (contentNode != null) preContentNodes else listOf(replyNode)

    // 1. replyStrip
    var replyStrip: ReplyStripMetaDTO? = null
    val stripNode = findFirstInList(preSearchRoots, excludedGroupSet) {
      HtmlDom.hasTag(it, "a") && HtmlDom.hasClass(it, "reply-strip")
    }
    if (stripNode != null) {
      val (targetReplyId, targetPage) = V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr(stripNode, "href"))
      val whoNode = HtmlDom.findFirst(stripNode) {
        HtmlDom.hasTag(it, "span") && HtmlDom.hasClass(it, "reply-strip-who")
      }
      val textNode = HtmlDom.findFirst(stripNode) {
        HtmlDom.hasTag(it, "span") && HtmlDom.hasClass(it, "reply-strip-text")
      }
      val whoRaw = whoNode?.let { V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(it)) } ?: ""
      val stripPlain = HtmlDom.plainText(stripNode)
      val floorNum = V2exHtmlUtils.extractFloorNumber(whoRaw) ?: V2exHtmlUtils.extractFloorNumber(stripPlain)
      val whoCleanCandidate = quoteStripTailRegex.replace(whoRaw, "").trim { it.isWhitespace() || it == '\u00A0' }
      val whoClean = whoCleanCandidate.ifEmpty { whoRaw }
      val text = textNode?.let { V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(it)) } ?: ""
      replyStrip = ReplyStripMetaDTO(
        targetReplyId = targetReplyId,
        targetPage = targetPage,
        who = whoClean,
        text = text,
        floor = floorNum,
      )
      if (parentId == null) parentId = targetReplyId
    }

    // 2. replyQuote
    var replyQuote: ReplyQuoteNodeDTO? = null
    val quoteNode = findFirstInList(preSearchRoots, excludedGroupSet) {
      (HtmlDom.hasTag(it, "div") || HtmlDom.hasTag(it, "blockquote")) && HtmlDom.hasClass(it, "reply-quote")
    }
    if (quoteNode != null) {
      replyQuote = parseReplyQuoteNode(quoteNode)
      if (parentId == null && replyQuote?.replyId != null) {
        parentId = replyQuote.replyId
      }
    }

    // 3. replyToLabel
    var replyToLabel: ReplyToLabelDTO? = null
    val replyToNode = findFirstInList(preSearchRoots, excludedGroupSet) {
      HtmlDom.hasTag(it, "div") && HtmlDom.hasClass(it, "reply-to")
    }
    if (replyToNode != null) {
      val linkNode = HtmlDom.findFirst(replyToNode) {
        HtmlDom.hasTag(it, "a") &&
          V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr(it, "href")).first != null
      }
      val (targetReplyId, targetPage) = V2exHtmlUtils.parseReplyLinkHref(linkNode?.let { HtmlDom.attr(it, "href") })
      val text = V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(replyToNode))
      val floorNum = V2exHtmlUtils.extractFloorNumber(text)
      if (text.isNotEmpty()) {
        replyToLabel = ReplyToLabelDTO(
          targetReplyId = targetReplyId,
          targetPage = targetPage,
          text = text,
          floor = floorNum,
        )
        if (parentId == null) parentId = targetReplyId
      }
    }

    // 4. Header scope (preContentNodes excluding reply-quote / reply-to / reply-strip / reply-group)
    val headerExcluded = HtmlDom.identitySetOf(excludedGroupSet)
    for (node in preContentNodes) {
      val cls = HtmlDom.attr(node, "class")
      if (((HtmlDom.hasTag(node, "div") || HtmlDom.hasTag(node, "blockquote")) && HtmlDom.hasClassToken(cls, "reply-quote")) ||
        (HtmlDom.hasTag(node, "div") && HtmlDom.hasClassToken(cls, "reply-to")) ||
        (HtmlDom.hasTag(node, "a") && HtmlDom.hasClassToken(cls, "reply-strip"))
      ) {
        headerExcluded.add(node)
      }
    }
    val headerNodes = preContentNodes.filter { !isInsideExcluded(it, replyNode, headerExcluded) }

    val headerChips = parseChipRefs(headerNodes)
    val replyChip = headerChips.firstOrNull()
    if (parentId == null && replyChip != null) {
      parentId = replyChip.targetReplyId
    }

    var replyLineTo: ReplyChipRefDTO? = null
    val lineToNode = headerNodes.firstOrNull { HtmlDom.hasTag(it, "a") && HtmlDom.hasClass(it, "reply-line-to") }
    if (lineToNode != null) {
      val (hrefReplyId, hrefPage) = V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr(lineToNode, "href"))
      val label = V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(lineToNode))
      val floorNum = V2exHtmlUtils.extractFloorNumber(label)
      val targetId = hrefReplyId ?: parentId
      if (targetId != null) {
        replyLineTo = ReplyChipRefDTO(
          targetReplyId = targetId,
          targetPage = hrefPage,
          label = label.ifEmpty { "#${floorNum ?: targetId}" },
          floor = floorNum,
        )
        if (parentId == null) parentId = targetId
      }
    }

    // answeredBy in postContentNodes
    var answeredBy: List<ReplyChipRefDTO>? = null
    val answeredNode = postContentNodes.firstOrNull {
      HtmlDom.hasTag(it, "div") && HtmlDom.hasClass(it, "reply-answered")
    }
    if (answeredNode != null) {
      val answeredChips = parseChipRefs(HtmlDom.findAll(answeredNode) { true })
      if (answeredChips.isNotEmpty()) {
        answeredBy = answeredChips
      }
    }

    // avatar & memberId
    var avatar: String? = null
    val avatarImg = headerNodes.firstOrNull { HtmlDom.hasTag(it, "img") && HtmlDom.hasClass(it, "avatar") }
    if (avatarImg != null) {
      avatar = V2exHtmlUtils.normalizeAvatarUrl(HtmlDom.attr(avatarImg, "data-src") ?: HtmlDom.attr(avatarImg, "src"))
      if (memberId == null) {
        memberId = HtmlDom.attr(avatarImg, "data-uid")?.toIntOrNull()?.takeIf { it > 0 }
      }
    }

    // username
    var username = "未知用户"
    val strongMember = headerNodes.firstOrNull { node ->
      HtmlDom.hasTag(node, "a") &&
        (node.parent()?.let { HtmlDom.hasTag(it, "strong") } == true) &&
        V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(node, "href")) != null
    }
    if (strongMember != null) {
      val parsedName = V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(strongMember, "href"))
      if (parsedName != null) username = parsedName
    } else {
      val anyMember = headerNodes.firstOrNull {
        HtmlDom.hasTag(it, "a") && V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(it, "href")) != null
      }
      if (anyMember != null) {
        val parsedName = V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(anyMember, "href"))
        if (parsedName != null) username = parsedName
      }
    }

    // isPro
    val isPro = headerNodes.any { node ->
      val tokens = HtmlDom.classTokensLower(HtmlDom.attr(node, "class"))
      if (tokens.contains("badge-pro") ||
        tokens.contains("badge_pro") ||
        (tokens.contains("badge") && tokens.contains("pro"))
      ) {
        return@any true
      }
      HtmlDom.hasTag(node, "span") && HtmlDom.plainText(node).equals("PRO", ignoreCase = true)
    }

    // ago / created
    var created = 0L
    var createdText: String? = null
    val agoNode = headerNodes.firstOrNull { HtmlDom.hasTag(it, "span") && HtmlDom.hasClass(it, "ago") }
    if (agoNode != null) {
      created = V2exHtmlUtils.parseV2exTimestamp(HtmlDom.attr(agoNode, "title"))
      val text = HtmlDom.plainText(agoNode)
      if (text.isNotEmpty()) createdText = text
    }

    // floor
    var floor: Int? = null
    val noNode = headerNodes.firstOrNull { HtmlDom.hasTag(it, "span") && HtmlDom.hasClass(it, "no") }
    if (noNode != null) {
      floor = HtmlDom.plainText(noNode).toIntOrNull()?.takeIf { it > 0 }
    }

    // thanked & thanks
    val thanked = headerNodes.any { HtmlDom.hasClass(it, "thanked") }
    var thanks: Int? = null
    val thanksSpan = headerNodes.firstOrNull {
      HtmlDom.hasTag(it, "span") && HtmlDom.hasClass(it, "small") && HtmlDom.hasClass(it, "fade")
    }
    if (thanksSpan != null) {
      thanks = V2exHtmlUtils.extractFirstPositiveInt(HtmlDom.plainText(thanksSpan))
    }

    val isTreeStraight = preContentNodes.any { HtmlDom.hasClass(it, "reply-tree-straight") }
    var treeMoreLabel: String? = null
    val moreBtn = postContentNodes.firstOrNull {
      HtmlDom.hasTag(it, "button") && HtmlDom.hasClass(it, "reply-tree-more")
    }
    if (moreBtn != null) {
      val label = V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(moreBtn))
      if (label.isNotEmpty()) treeMoreLabel = label
    }

    return ReplyDTO(
      id = id,
      content = content,
      contentRendered = contentRendered.ifEmpty { null },
      created = created,
      createdText = createdText,
      floor = floor,
      thanks = thanks,
      thanked = thanked,
      member = TopicMemberDTO(
        id = memberId,
        username = username,
        avatar = avatar,
        isPro = if (isPro) true else null,
      ),
      parentId = parentId,
      threadDepth = threadDepth,
      threadGroupRootId = null,
      threadGroupOrphan = null,
      isTreeStraight = if (isTreeStraight) true else null,
      treeMoreLabel = treeMoreLabel,
      replyStrip = replyStrip,
      replyChip = replyChip,
      replyLineTo = replyLineTo,
      answeredBy = answeredBy,
      replyQuote = replyQuote,
      replyToLabel = replyToLabel,
      contentWithoutReplyAt = contentWithoutReplyAt,
      contentRenderedWithoutReplyAt = contentRenderedWithoutReplyAt,
    )
  }

  private fun parseReplyQuoteNode(quoteNode: Element): ReplyQuoteNodeDTO? {
    val excluded = HtmlDom.identitySetOf<Node>()
    var collapsedParent: ReplyQuoteNodeDTO? = null
    var crossPageParent: ReplyCrossPageParentDTO? = null

    val detailsNode = findFirstExcluding(quoteNode, excluded) {
      HtmlDom.hasTag(it, "details") && HtmlDom.hasClass(it, "reply-quote-up")
    }
    if (detailsNode != null) {
      val nestedQuote = HtmlDom.findFirst(detailsNode) {
        (HtmlDom.hasTag(it, "div") || HtmlDom.hasTag(it, "blockquote")) && HtmlDom.hasClass(it, "reply-quote")
      }
      if (nestedQuote != null) {
        collapsedParent = parseReplyQuoteNode(nestedQuote)
      }
      excluded.add(detailsNode)
    } else {
      val crossLink = findFirstExcluding(quoteNode, excluded) {
        HtmlDom.hasTag(it, "a") && HtmlDom.hasClass(it, "reply-quote-up")
      }
      if (crossLink != null) {
        val (targetReplyId, targetPage) = V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr(crossLink, "href"))
        val label = V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(crossLink))
        crossPageParent = ReplyCrossPageParentDTO(
          label = label.ifEmpty { "查看更早的上文" },
          replyId = targetReplyId,
          page = targetPage,
        )
        excluded.add(crossLink)
      }
    }

    val directNestedQuote = findFirstExcluding(quoteNode, excluded) {
      it !== quoteNode &&
        (HtmlDom.hasTag(it, "div") || HtmlDom.hasTag(it, "blockquote")) &&
        HtmlDom.hasClass(it, "reply-quote")
    }
    if (directNestedQuote != null) {
      if (collapsedParent == null) {
        collapsedParent = parseReplyQuoteNode(directNestedQuote)
      }
      excluded.add(directNestedQuote)
    }

    val headNode = findFirstExcluding(quoteNode, excluded) {
      (HtmlDom.hasTag(it, "div") || HtmlDom.hasTag(it, "header") || HtmlDom.hasTag(it, "p") || HtmlDom.hasTag(it, "span")) &&
        HtmlDom.hasClass(it, "reply-quote-head")
    }
    val textNode = findFirstExcluding(quoteNode, excluded) {
      (HtmlDom.hasTag(it, "div") || HtmlDom.hasTag(it, "p") || HtmlDom.hasTag(it, "span")) &&
        HtmlDom.hasClass(it, "reply-quote-text")
    }

    val headScopeNodes: List<Node> = when {
      headNode != null -> listOf(headNode)
      textNode != null -> collectChildrenBefore(target = textNode, parent = quoteNode).filter { !excluded.contains(it) }
      else -> quoteNode.childNodes().filter { !excluded.contains(it) }
    }

    val username = extractQuotedUsername(headScopeNodes)

    val noNode = findFirstInNodeList(headScopeNodes, excluded) {
      HtmlDom.hasClass(it, "reply-quote-no")
    }
    val floor: Int? = if (noNode != null) {
      V2exHtmlUtils.extractFirstPositiveInt(HtmlDom.plainText(noNode))
    } else {
      val headText = HtmlDom.plainText(headScopeNodes)
      V2exHtmlUtils.extractFloorNumber(headText)
    }

    val linkNode = findFirstInNodeList(headScopeNodes, excluded) {
      HtmlDom.hasTag(it, "a") &&
        V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr(it, "href")).first != null
    }
    val replyLinkHref = linkNode?.let { HtmlDom.attr(it, "href") }
    val (linkReplyId, linkPage) = V2exHtmlUtils.parseReplyLinkHref(replyLinkHref)

    var timeText: String? = null
    val timeNode = findFirstInNodeList(headScopeNodes, excluded) {
      HtmlDom.hasTag(it, "span") && HtmlDom.hasClass(it, "reply-quote-time")
    }
    if (timeNode != null) {
      val t = HtmlDom.plainText(timeNode)
      if (t.isNotEmpty()) timeText = t
    }

    val contentRendered: String
    val content: String
    if (textNode != null) {
      contentRendered = HtmlDom.innerHtml(textNode)
      content = HtmlDom.plainText(textNode)
    } else {
      val bodyExcluded = HtmlDom.identitySetOf<Node>(excluded)
      if (headNode != null) bodyExcluded.add(headNode)
      val bodyChildren = quoteNode.childNodes().filter { !bodyExcluded.contains(it) }
      contentRendered = bodyChildren.joinToString("") { HtmlDom.outerHtml(it) }
        .trim { it.isWhitespace() || it == '\u00A0' }
      content = HtmlDom.plainText(bodyChildren)
    }

    if (username.isEmpty() && content.isEmpty() && contentRendered.isEmpty()) {
      return null
    }

    return ReplyQuoteNodeDTO(
      replyId = linkReplyId,
      page = linkPage,
      username = username,
      floor = floor,
      timeText = timeText,
      content = content,
      contentRendered = contentRendered.ifEmpty { null },
      collapsedParent = collapsedParent,
      crossPageParent = crossPageParent,
    )
  }

  private fun extractQuotedUsername(scopeNodes: List<Node>): String {
    val emptySet = emptySet<Node>()
    val memberLink = findFirstInNodeList(scopeNodes, emptySet) {
      HtmlDom.hasTag(it, "a") && V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(it, "href")) != null
    }
    if (memberLink != null) {
      val inner = HtmlDom.plainText(memberLink)
      if (inner.isNotEmpty()) return inner
      val slug = V2exHtmlUtils.parseMemberUsername(HtmlDom.attr(memberLink, "href"))
      if (slug != null) {
        val decoded = V2exHtmlUtils.percentDecode(slug).trim { it.isWhitespace() || it == '\u00A0' }
        if (decoded.isNotEmpty()) return decoded
        if (slug.isNotEmpty()) return slug
      }
    }

    val darkLink = findFirstInNodeList(scopeNodes, emptySet) {
      HtmlDom.hasTag(it, "a") && HtmlDom.hasClass(it, "dark")
    }
    if (darkLink != null) {
      val text = HtmlDom.plainText(darkLink)
      if (text.isNotEmpty()) return text
    }

    val strong = findFirstInNodeList(scopeNodes, emptySet) { HtmlDom.hasTag(it, "strong") }
    if (strong != null) {
      val text = HtmlDom.plainText(strong)
      if (text.isNotEmpty()) return text
    }

    val anchors = findAllInNodeList(scopeNodes) { HtmlDom.hasTag(it, "a") }
    for (anchor in anchors) {
      if (HtmlDom.hasClass(anchor, "reply-quote-no") || HtmlDom.hasClass(anchor, "reply-quote-up")) {
        continue
      }
      val text = HtmlDom.plainText(anchor)
      if (text.isNotEmpty() && V2exHtmlUtils.firstCapture(onlyFloorRegex, text, group = 0) == null) {
        return text
      }
    }

    val fallbackOut = StringBuilder()
    for (node in scopeNodes) {
      appendQuotedFallbackText(node, fallbackOut)
    }
    val cleaned = V2exHtmlUtils.collapseSpaces(
      fallbackOut.toString()
        .replace('“', ' ')
        .replace('”', ' ')
        .replace('"', ' '),
    )
    return cleaned.ifEmpty { "未知用户" }
  }

  private fun appendQuotedFallbackText(node: Node, out: StringBuilder) {
    if (node is TextNode) {
      out.append(node.wholeText.replace('\u00A0', ' '))
      return
    }
    if (node !is Element) return
    val cls = HtmlDom.attr(node, "class")
    if (HtmlDom.hasClassToken(cls, "reply-quote-mark") ||
      HtmlDom.hasClassToken(cls, "reply-quote-no") ||
      HtmlDom.hasClassToken(cls, "reply-quote-time") ||
      HtmlDom.hasClassToken(cls, "reply-quote-up")
    ) {
      out.append(' ')
      return
    }
    for (child in node.childNodes()) {
      appendQuotedFallbackText(child, out)
    }
  }

  private fun parseChipRefs(nodes: List<Element>): List<ReplyChipRefDTO> {
    val chips = ArrayList<ReplyChipRefDTO>()
    for (node in nodes) {
      if (!HtmlDom.hasTag(node, "a") || !HtmlDom.hasClass(node, "reply-chip")) continue
      val label = V2exHtmlUtils.collapseSpaces(HtmlDom.plainText(node))
      val previewId = HtmlDom.attr(node, "data-reply-preview")?.toIntOrNull()?.takeIf { it > 0 }
      val (hrefReplyId, hrefPage) = V2exHtmlUtils.parseReplyLinkHref(HtmlDom.attr(node, "href"))
      val targetReplyId = previewId ?: hrefReplyId ?: continue
      val floor = V2exHtmlUtils.extractFloorNumber(label)
      chips.add(
        ReplyChipRefDTO(
          targetReplyId = targetReplyId,
          targetPage = hrefPage,
          label = label.ifEmpty { "#${floor ?: targetReplyId}" },
          floor = floor,
        ),
      )
    }
    return chips
  }

  // MARK: - Action State

  private fun parseActionState(
    root: Element,
    rawHtml: String,
    topicId: Int,
    replies: List<ReplyDTO>,
    supplements: List<TopicSupplementDTO>,
  ): TopicActionStateDTO {
    val once = V2exHtmlUtils.parseOnce(rawHtml, root)
    val isCollected = V2exHtmlUtils.firstCapture(unfavoriteTopicRegex, rawHtml, group = 0) != null

    var isThanked = HtmlDom.findFirst(root) { HtmlDom.hasClass(it, "topic_thanked") } != null
    if (!isThanked) {
      val thankDiv = HtmlDom.findFirst(root) {
        HtmlDom.hasTag(it, "div") &&
          HtmlDom.attr(it, "id")?.equals("topic_thank", ignoreCase = true) == true
      }
      if (thankDiv != null) {
        val text = HtmlDom.plainText(thankDiv)
        isThanked = V2exHtmlUtils.firstCapture(topicThankedTextRegex, text, group = 0) != null
      }
    }

    val thankedReplyIds = ArrayList<Int>()
    val replyThanksMap = LinkedHashMap<String, Int>()
    for (reply in replies) {
      if (reply.thanked) {
        thankedReplyIds.add(reply.id)
      }
      val thanks = reply.thanks
      if (thanks != null && thanks > 0) {
        replyThanksMap[reply.id.toString()] = thanks
      }
    }

    val appendPattern = Regex(
      "href=[\"'](?:https?://[^\"']+)?/append/topic/$topicId(?:[?\"'#]|[\"'])",
      RegexOption.IGNORE_CASE,
    )
    val canAppend = topicId > 0 && V2exHtmlUtils.firstCapture(appendPattern, rawHtml, group = 0) != null

    return TopicActionStateDTO(
      once = once,
      isCollected = isCollected,
      isThanked = isThanked,
      thankedReplyIds = thankedReplyIds,
      replyThanksMap = replyThanksMap,
      supplements = supplements,
      canAppend = canAppend,
    )
  }

  // MARK: - Traversal Helpers

  private fun extractReplyId(node: Element): Int? {
    val idAttr = HtmlDom.attr(node, "id") ?: return null
    val numStr = V2exHtmlUtils.firstCapture(replyIdAttrRegex, idAttr) ?: return null
    return numStr.toIntOrNull()?.takeIf { it > 0 }
  }

  private fun isReplyElement(node: Element): Boolean {
    return HtmlDom.hasTag(node, "div") && extractReplyId(node) != null
  }

  private fun findDirectNestedReplyGroups(replyNode: Element): List<Element> {
    val groups = ArrayList<Element>()
    HtmlDom.walkElements(replyNode) { node ->
      if (node === replyNode) return@walkElements WalkAction.CONTINUE
      if (HtmlDom.hasTag(node, "div") && HtmlDom.hasClass(node, "reply-group")) {
        groups.add(node)
        return@walkElements WalkAction.SKIP_CHILDREN
      }
      WalkAction.CONTINUE
    }
    return groups
  }

  private inline fun findFirstExcluding(
    root: Element,
    excluding: Set<Node>,
    predicate: (Element) -> Boolean,
  ): Element? {
    var found: Element? = null
    HtmlDom.walkElements(root) { node ->
      if (excluding.contains(node)) return@walkElements WalkAction.SKIP_CHILDREN
      if (predicate(node)) {
        found = node
        return@walkElements WalkAction.STOP
      }
      WalkAction.CONTINUE
    }
    return found
  }

  private inline fun findFirstInList(
    roots: List<Element>,
    excluding: Set<Node>,
    predicate: (Element) -> Boolean,
  ): Element? {
    for (root in roots) {
      if (excluding.contains(root)) continue
      if (predicate(root)) return root
      val found = findFirstExcluding(root, excluding, predicate)
      if (found != null) return found
    }
    return null
  }

  private inline fun findFirstInNodeList(
    roots: List<Node>,
    excluding: Set<Node>,
    predicate: (Element) -> Boolean,
  ): Element? {
    for (root in roots) {
      if (root !is Element) continue
      if (excluding.contains(root)) continue
      if (predicate(root)) return root
      val found = findFirstExcluding(root, excluding, predicate)
      if (found != null) return found
    }
    return null
  }

  private inline fun findAllInNodeList(
    roots: List<Node>,
    predicate: (Element) -> Boolean,
  ): List<Element> {
    val results = ArrayList<Element>()
    for (root in roots) {
      if (root !is Element) continue
      if (predicate(root)) results.add(root)
      results.addAll(HtmlDom.findAll(root, predicate))
    }
    return results
  }

  private fun isInsideExcluded(
    node: Element,
    ancestorLimit: Element,
    excluded: Set<Element>,
  ): Boolean {
    var current: Element? = node
    while (current != null) {
      if (excluded.contains(current)) return true
      if (current === ancestorLimit) break
      current = current.parent()
    }
    return false
  }

  private fun collectChildrenBefore(target: Node, parent: Element): List<Node> {
    val out = ArrayList<Node>()
    for (cur in parent.childNodes()) {
      if (cur === target) break
      out.add(cur)
    }
    return out
  }
}
