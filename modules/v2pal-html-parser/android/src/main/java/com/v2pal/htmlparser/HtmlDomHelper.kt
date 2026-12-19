package com.v2pal.htmlparser

import org.jsoup.Jsoup
import org.jsoup.nodes.Document
import org.jsoup.nodes.Element
import org.jsoup.nodes.Node
import org.jsoup.nodes.TextNode
import java.net.URLDecoder
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Collections
import java.util.IdentityHashMap
import java.util.Locale

internal enum class WalkAction {
  CONTINUE,
  SKIP_CHILDREN,
  STOP,
}

internal object HtmlDom {
  fun parseDocument(html: String): Document? {
    if (html.isEmpty()) return null
    val doc = Jsoup.parse(html)
    doc.outputSettings().prettyPrint(false)
    return doc
  }

  fun parseFragment(innerHtml: String): Element {
    val doc = Jsoup.parseBodyFragment(innerHtml)
    doc.outputSettings().prettyPrint(false)
    return doc.body()
  }

  fun hasTag(node: Element, expectedLower: String): Boolean {
    return node.tagName().equals(expectedLower, ignoreCase = true)
  }

  fun attr(node: Element, name: String): String? {
    return if (node.hasAttr(name)) node.attr(name) else null
  }

  fun hasClass(node: Element, target: String): Boolean {
    return hasClassToken(attr(node, "class"), target)
  }

  fun hasClassToken(classAttr: String?, target: String): Boolean {
    if (classAttr.isNullOrEmpty()) return false
    var i = 0
    val len = classAttr.length
    while (i < len) {
      while (i < len && classAttr[i].isWhitespace()) i++
      if (i >= len) break
      val start = i
      while (i < len && !classAttr[i].isWhitespace()) i++
      if (i - start == target.length && classAttr.regionMatches(start, target, 0, target.length, ignoreCase = true)) {
        return true
      }
    }
    return false
  }

  fun classTokensLower(classAttr: String?): List<String> {
    if (classAttr.isNullOrEmpty()) return emptyList()
    val tokens = ArrayList<String>(4)
    var i = 0
    val len = classAttr.length
    while (i < len) {
      while (i < len && classAttr[i].isWhitespace()) i++
      if (i >= len) break
      val start = i
      while (i < len && !classAttr[i].isWhitespace()) i++
      tokens.add(classAttr.substring(start, i).lowercase(Locale.ROOT))
    }
    return tokens
  }

  fun <T : Any> identitySetOf(items: Iterable<T> = emptyList()): MutableSet<T> {
    val set = Collections.newSetFromMap(IdentityHashMap<T, Boolean>())
    for (item in items) {
      set.add(item)
    }
    return set
  }

  inline fun findFirst(root: Element, predicate: (Element) -> Boolean): Element? {
    val stack = ArrayDeque<Element>()
    val rootChildren = root.children()
    for (i in rootChildren.size - 1 downTo 0) {
      stack.addLast(rootChildren[i])
    }
    while (stack.isNotEmpty()) {
      val node = stack.removeLast()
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

  inline fun findAll(root: Element, predicate: (Element) -> Boolean): List<Element> {
    val results = ArrayList<Element>()
    val stack = ArrayDeque<Element>()
    val rootChildren = root.children()
    for (i in rootChildren.size - 1 downTo 0) {
      stack.addLast(rootChildren[i])
    }
    while (stack.isNotEmpty()) {
      val node = stack.removeLast()
      if (predicate(node)) {
        results.add(node)
      }
      val children = node.children()
      for (i in children.size - 1 downTo 0) {
        stack.addLast(children[i])
      }
    }
    return results
  }

  inline fun walkElements(root: Element, visitor: (Element) -> WalkAction) {
    val stack = ArrayDeque<Element>()
    stack.addLast(root)
    while (stack.isNotEmpty()) {
      val node = stack.removeLast()
      when (visitor(node)) {
        WalkAction.STOP -> return
        WalkAction.SKIP_CHILDREN -> continue
        WalkAction.CONTINUE -> {}
      }
      val children = node.children()
      for (i in children.size - 1 downTo 0) {
        stack.addLast(children[i])
      }
    }
  }

  fun innerHtml(node: Element): String {
    node.ownerDocument()?.outputSettings()?.prettyPrint(false)
    return node.html().trim { it.isWhitespace() || it == '\u00A0' }
  }

  fun outerHtml(node: Node): String {
    node.ownerDocument()?.outputSettings()?.prettyPrint(false)
    return node.outerHtml()
  }

  fun plainText(node: Element): String {
    val out = StringBuilder()
    appendPlainTextFromChildren(node, out)
    return normalizePlainText(out.toString())
  }

  fun plainText(nodes: List<Node>): String {
    val out = StringBuilder()
    for (node in nodes) {
      appendPlainTextNode(node, out)
    }
    return normalizePlainText(out.toString())
  }

  private fun appendPlainTextFromChildren(node: Element, out: StringBuilder) {
    for (child in node.childNodes()) {
      appendPlainTextNode(child, out)
    }
  }

  private fun appendPlainTextNode(node: Node, out: StringBuilder) {
    if (node is TextNode) {
      val text = node.wholeText
      if (text.indexOf('\u00A0') >= 0) {
        out.append(text.replace('\u00A0', ' '))
      } else {
        out.append(text)
      }
      return
    }
    if (node !is Element) {
      return
    }
    if (hasTag(node, "br")) {
      out.append('\n')
      return
    }
    appendPlainTextFromChildren(node, out)
    if (hasTag(node, "p")) {
      out.append('\n')
    }
  }

  fun normalizePlainText(raw: String): String {
    var collapsed = raw
    while (collapsed.contains("\n\n\n")) {
      collapsed = collapsed.replace("\n\n\n", "\n\n")
    }
    return collapsed.trim { it.isWhitespace() || it == '\u00A0' }
  }
}

internal object V2exHtmlUtils {
  private val blockedRegex = Regex("\\bblocked\\s*=\\s*\\[([^\\]]*)\\]")
  private val ignoredRegex = Regex("\\bignored_topics\\s*=\\s*\\[([^\\]]*)\\]")
  private val onceFallbackPatterns = listOf(
    Regex("/(?:un)?favorite/topic/\\d+\\?once=(\\d+)", RegexOption.IGNORE_CASE),
    Regex("/(?:un)?favorite/node/\\d+\\?once=(\\d+)", RegexOption.IGNORE_CASE),
    Regex("/signout\\?once=(\\d+)", RegexOption.IGNORE_CASE),
    Regex("deleteNotification\\(\\d+,\\s*(\\d+)\\)", RegexOption.IGNORE_CASE),
    Regex("[?&]once=(\\d+)", RegexOption.IGNORE_CASE),
  )
  private val digitsRegex = Regex("^\\d+$")
  private val collapseSpacesRegex = Regex("\\s+")
  private val memberHrefRegex = Regex(
    "^(?:https?://[^/]+)?/(?:member|u)/([^/?#]+)",
    RegexOption.IGNORE_CASE,
  )
  private val nodeHrefRegex = Regex("^/go/([^/?#]+)", RegexOption.IGNORE_CASE)
  private val replyHashRegex = Regex("#r_(\\d+)", RegexOption.IGNORE_CASE)
  private val replyPageRegex = Regex("[?&]p=(\\d+)", RegexOption.IGNORE_CASE)
  private val floorNumberRegex = Regex("#(\\d+)")
  private val digitsExtractRegex = Regex("(\\d+)")
  private val leadingReplyAtFillerRegex = Regex(
    "^(?:&nbsp;|[ \\t]|<br\\s*/?>)+",
    RegexOption.IGNORE_CASE,
  )

  private val timestampFormatters = listOf(
    DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss XXX", Locale.US),
    DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US),
    DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss XX", Locale.US),
    DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssXX", Locale.US),
    DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss X", Locale.US),
  )
  private val localDateTimeFormatters = listOf(
    DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss", Locale.US),
    DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss", Locale.US),
  )
  private val defaultV2exOffset: ZoneOffset = ZoneOffset.ofHours(8)

  fun encodeTopicPageJson(payload: TopicPagePayloadDTO): String {
    return JsonWriter(8192).build { writeTopicPagePayload(payload) }
  }

  fun encodePaginatedTopicsJson(payload: PaginatedTopicsDTO): String {
    return JsonWriter(4096).build { writePaginatedTopics(payload) }
  }

  fun normalizeAvatarUrl(url: String?): String? {
    if (url.isNullOrEmpty()) return null
    return if (url.startsWith("//")) "https:$url" else url
  }

  fun collapseSpaces(input: String): String {
    return collapseSpacesRegex.replace(input, " ").trim { it.isWhitespace() || it == '\u00A0' }
  }

  fun percentDecode(input: String): String {
    if (input.indexOf('%') < 0) return input
    return try {
      URLDecoder.decode(input.replace("+", "%2B"), "UTF-8")
    } catch (_: Exception) {
      input
    }
  }

  private fun asciiDigit(ch: Char): Int {
    return if (ch in '0'..'9') ch - '0' else -1
  }

  private fun parseTwoDigits(s: String, offset: Int): Int {
    if (offset + 1 >= s.length) return -1
    val a = asciiDigit(s[offset])
    val b = asciiDigit(s[offset + 1])
    return if (a >= 0 && b >= 0) a * 10 + b else -1
  }

  private fun parseFourDigits(s: String, offset: Int): Int {
    if (offset + 3 >= s.length) return -1
    val a = asciiDigit(s[offset])
    val b = asciiDigit(s[offset + 1])
    val c = asciiDigit(s[offset + 2])
    val d = asciiDigit(s[offset + 3])
    return if (a >= 0 && b >= 0 && c >= 0 && d >= 0) {
      a * 1000 + b * 100 + c * 10 + d
    } else {
      -1
    }
  }

  fun parseV2exTimestamp(raw: String?): Long {
    if (raw == null) return 0L
    val trimmed = raw.trim { it.isWhitespace() || it == '\u00A0' }
    if (trimmed.isEmpty()) return 0L

    // Fast path for "YYYY-MM-DD[ T]HH:mm:ss[ ±HH:?MM|Z]"
    if (trimmed.length >= 19 &&
      trimmed[4] == '-' &&
      trimmed[7] == '-' &&
      (trimmed[10] == ' ' || trimmed[10] == 'T') &&
      trimmed[13] == ':' &&
      trimmed[16] == ':'
    ) {
      val year = parseFourDigits(trimmed, 0)
      val month = parseTwoDigits(trimmed, 5)
      val day = parseTwoDigits(trimmed, 8)
      val hour = parseTwoDigits(trimmed, 11)
      val minute = parseTwoDigits(trimmed, 14)
      val second = parseTwoDigits(trimmed, 17)
      if (year >= 0 && month in 1..12 && day in 1..31 && hour in 0..23 && minute in 0..59 && second in 0..59) {
        var idx = 19
        while (idx < trimmed.length && trimmed[idx] == ' ') idx++
        var tzOffsetSeconds: Int? = null
        if (idx == trimmed.length) {
          tzOffsetSeconds = 0
        } else if (trimmed[idx] == 'Z' || trimmed[idx] == 'z') {
          tzOffsetSeconds = 0
        } else if (trimmed[idx] == '+' || trimmed[idx] == '-') {
          val sign = if (trimmed[idx] == '+') 1 else -1
          val remStart = idx + 1
          val remLen = trimmed.length - remStart
          if (remLen >= 5 && trimmed[remStart + 2] == ':') {
            val tzH = parseTwoDigits(trimmed, remStart)
            val tzM = parseTwoDigits(trimmed, remStart + 3)
            if (tzH >= 0 && tzM >= 0) {
              tzOffsetSeconds = sign * (tzH * 3600 + tzM * 60)
            }
          } else if (remLen >= 4) {
            val tzH = parseTwoDigits(trimmed, remStart)
            val tzM = parseTwoDigits(trimmed, remStart + 2)
            if (tzH >= 0 && tzM >= 0) {
              tzOffsetSeconds = sign * (tzH * 3600 + tzM * 60)
            }
          }
        }
        if (tzOffsetSeconds != null) {
          try {
            return LocalDateTime.of(year, month, day, hour, minute, second)
              .toEpochSecond(ZoneOffset.ofTotalSeconds(tzOffsetSeconds))
          } catch (_: Exception) {
            // Fall through to formatter path
          }
        }
      }
    }

    var normalized = trimmed
    val spaceIdx = normalized.indexOf(' ')
    if (spaceIdx == 10) {
      normalized = normalized.substring(0, 10) + "T" + normalized.substring(11)
    }
    normalized = normalized.replace(" +", "+").replace(" -", "-")

    try {
      return Instant.parse(normalized).epochSecond
    } catch (_: Exception) {
    }
    try {
      return OffsetDateTime.parse(normalized).toEpochSecond()
    } catch (_: Exception) {
    }

    for (fmt in timestampFormatters) {
      try {
        return OffsetDateTime.parse(normalized, fmt).toEpochSecond()
      } catch (_: Exception) {
      }
      try {
        return OffsetDateTime.parse(trimmed, fmt).toEpochSecond()
      } catch (_: Exception) {
      }
    }
    for (fmt in localDateTimeFormatters) {
      try {
        return LocalDateTime.parse(normalized, fmt).toEpochSecond(defaultV2exOffset)
      } catch (_: Exception) {
      }
      try {
        return LocalDateTime.parse(trimmed, fmt).toEpochSecond(defaultV2exOffset)
      } catch (_: Exception) {
      }
    }
    return 0L
  }

  fun firstCapture(regex: Regex, text: String, group: Int = 1): String? {
    val match = regex.find(text) ?: return null
    return if (group < match.groupValues.size) match.groupValues[group] else null
  }

  fun parseNumericIdList(raw: String?): List<Int> {
    if (raw.isNullOrEmpty()) return emptyList()
    val seen = HashSet<Int>()
    val ids = ArrayList<Int>()
    for (part in raw.split(',')) {
      val num = part.trim { it.isWhitespace() || it == '\u00A0' }.toIntOrNull()
      if (num != null && num > 0 && seen.add(num)) {
        ids.add(num)
      }
    }
    return ids
  }

  fun parseWebBlacklist(rawHtml: String): WebBlacklistDTO {
    val blockedRaw = firstCapture(blockedRegex, rawHtml)
    val ignoredRaw = firstCapture(ignoredRegex, rawHtml)
    return WebBlacklistDTO(
      hasBlacklistMarker = blockedRaw != null || ignoredRaw != null,
      blockedMemberIds = parseNumericIdList(blockedRaw),
      ignoredTopicIds = parseNumericIdList(ignoredRaw),
    )
  }

  fun parseOnce(rawHtml: String, root: Element?): String? {
    if (root != null) {
      val inputs = HtmlDom.findAll(root) { node ->
        HtmlDom.hasTag(node, "input") &&
          HtmlDom.attr(node, "name")?.equals("once", ignoreCase = true) == true
      }
      for (input in inputs) {
        val value = HtmlDom.attr(input, "value")
        if (!value.isNullOrEmpty() && digitsRegex.matches(value)) {
          return value
        }
      }
    }
    for (regex in onceFallbackPatterns) {
      val found = firstCapture(regex, rawHtml)
      if (found != null) return found
    }
    return null
  }

  fun parseMemberUsername(href: String?): String? {
    if (href == null) return null
    return firstCapture(memberHrefRegex, href)
  }

  fun parseNodeName(href: String?): String? {
    if (href == null) return null
    return firstCapture(nodeHrefRegex, href)
  }

  fun parseReplyLinkHref(href: String?): Pair<Int?, Int?> {
    if (href.isNullOrEmpty()) return null to null
    val replyId = firstCapture(replyHashRegex, href)?.toIntOrNull()?.takeIf { it > 0 }
    val page = firstCapture(replyPageRegex, href)?.toIntOrNull()?.takeIf { it > 0 }
    return replyId to page
  }

  fun extractFloorNumber(text: String): Int? {
    return firstCapture(floorNumberRegex, text)?.toIntOrNull()?.takeIf { it > 0 }
  }

  fun extractFirstPositiveInt(text: String): Int? {
    return firstCapture(digitsExtractRegex, text)?.toIntOrNull()?.takeIf { it > 0 }
  }

  fun isProBadge(node: Element, allowPlainSpan: Boolean = true): Boolean {
    val tokens = HtmlDom.classTokensLower(HtmlDom.attr(node, "class"))
    return tokens.contains("badge-pro") || tokens.contains("badge_pro") || tokens.contains("badgepro") ||
      (tokens.contains("badge") && tokens.contains("pro")) ||
      (allowPlainSpan && HtmlDom.hasTag(node, "span") && HtmlDom.plainText(node).equals("PRO", ignoreCase = true))
  }

  fun proTier(badge: Element?): Int? {
    if (badge == null) return null
    return HtmlDom.classTokensLower(HtmlDom.attr(badge, "class")).firstNotNullOfOrNull { token ->
      if (token.startsWith("pro-t")) token.drop(5).toIntOrNull()?.takeIf { it > 0 } else null
    }
  }

  fun stripLeadingReplyAtFiller(html: String): String {
    var working = html
    while (true) {
      val match = leadingReplyAtFillerRegex.find(working) ?: break
      if (match.range.first != 0) break
      working = working.substring(match.range.last + 1)
    }
    return working
  }

  fun stripReplyAtPrefix(contentNode: Element, renderedHtml: String): Pair<String?, String?> {
    if (renderedHtml.isEmpty()) return null to null
    val replyAtSpan = HtmlDom.findFirst(contentNode) {
      HtmlDom.hasTag(it, "span") && HtmlDom.hasClass(it, "reply-at")
    } ?: return null to null

    replyAtSpan.remove()

    val remaining = HtmlDom.innerHtml(contentNode)
    val strippedHtml = stripLeadingReplyAtFiller(remaining).trim { it.isWhitespace() || it == '\u00A0' }
    val plain = HtmlDom.plainText(contentNode)
    return plain to strippedHtml
  }

  fun extractAvatar(scope: Element): Pair<String?, Int?> {
    val img = HtmlDom.findFirst(scope) {
      HtmlDom.hasTag(it, "img") && HtmlDom.hasClass(it, "avatar")
    } ?: return null to null
    val rawSrc = HtmlDom.attr(img, "data-src") ?: HtmlDom.attr(img, "src")
    val avatar = normalizeAvatarUrl(rawSrc)
    val uid = HtmlDom.attr(img, "data-uid")?.toIntOrNull()?.takeIf { it > 0 }
    return avatar to uid
  }
}
