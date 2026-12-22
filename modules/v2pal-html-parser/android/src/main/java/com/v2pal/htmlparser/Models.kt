package com.v2pal.htmlparser

internal data class WebBlacklistDTO(
  val hasBlacklistMarker: Boolean,
  val blockedMemberIds: List<Int>,
  val ignoredTopicIds: List<Int>,
)

internal data class TopicSupplementDTO(
  val id: Int,
  val content: String,
  val contentRendered: String?,
  val created: Long,
  val createdText: String?,
)

internal data class TopicMemberDTO(
  val id: Int?,
  val username: String,
  val avatar: String?,
  val isPro: Boolean?,
  val proTier: Int?,
)

internal data class TopicNodeDTO(
  val name: String,
  val title: String,
  val avatar: String?,
)

internal data class TopicSummaryDTO(
  val id: Int,
  val title: String,
  val content: String?,
  val contentRendered: String?,
  val url: String?,
  val replies: Int,
  val created: Long,
  val lastModified: Long?,
  val lastTouched: Long?,
  val lastReplyBy: String?,
  val member: TopicMemberDTO?,
  val node: TopicNodeDTO?,
  val isPinned: Boolean? = null,
)

internal data class TopicDetailDTO(
  val id: Int,
  val title: String,
  val content: String?,
  val contentRendered: String?,
  val url: String?,
  val replies: Int,
  val created: Long,
  val member: TopicMemberDTO?,
  val node: TopicNodeDTO?,
  val supplements: List<TopicSupplementDTO>?,
)

internal data class ReplyStripMetaDTO(
  val targetReplyId: Int?,
  val targetPage: Int?,
  val who: String,
  val text: String,
  val floor: Int?,
)

internal data class ReplyChipRefDTO(
  val targetReplyId: Int,
  val targetPage: Int?,
  val label: String,
  val floor: Int?,
)

internal data class ReplyCrossPageParentDTO(
  val label: String,
  val replyId: Int?,
  val page: Int?,
)

internal class ReplyQuoteNodeDTO(
  val replyId: Int?,
  val page: Int?,
  val username: String,
  val floor: Int?,
  val timeText: String?,
  val content: String,
  val contentRendered: String?,
  val collapsedParent: ReplyQuoteNodeDTO?,
  val crossPageParent: ReplyCrossPageParentDTO?,
)

internal data class ReplyPreviewDTO(
  val id: Int,
  val username: String,
  val avatar: String?,
  val floor: Int?,
  val createdText: String?,
  val content: String,
  val contentRendered: String?,
)

internal data class ReplyToLabelDTO(
  val targetReplyId: Int?,
  val targetPage: Int?,
  val text: String,
  val floor: Int?,
)

internal data class ReplyDTO(
  val id: Int,
  val content: String,
  val contentRendered: String?,
  val created: Long,
  val createdText: String?,
  val floor: Int?,
  val thanks: Int?,
  val thanked: Boolean,
  val member: TopicMemberDTO,
  var parentId: Int? = null,
  var threadDepth: Int? = null,
  var threadGroupRootId: Int? = null,
  var threadGroupOrphan: Boolean? = null,
  val isTreeStraight: Boolean? = null,
  val treeMoreLabel: String? = null,
  val replyStrip: ReplyStripMetaDTO? = null,
  val replyChip: ReplyChipRefDTO? = null,
  val replyLineTo: ReplyChipRefDTO? = null,
  val answeredBy: List<ReplyChipRefDTO>? = null,
  val replyQuote: ReplyQuoteNodeDTO? = null,
  val replyToLabel: ReplyToLabelDTO? = null,
  val contentWithoutReplyAt: String? = null,
  val contentRenderedWithoutReplyAt: String? = null,
)

internal data class PaginatedRepliesDTO(
  val items: List<ReplyDTO>,
  val page: Int,
  val hasMore: Boolean,
  val source: String,
  val replyThreadStyle: String?,
  val replyPreviews: Map<String, ReplyPreviewDTO>?,
  val replyParentFieldName: String?,
)

internal data class TopicActionStateDTO(
  val once: String?,
  val isCollected: Boolean,
  val isThanked: Boolean,
  val thankedReplyIds: List<Int>,
  val replyThanksMap: Map<String, Int>,
  val supplements: List<TopicSupplementDTO>,
  val canAppend: Boolean,
)

internal data class TopicPagePayloadDTO(
  val detail: TopicDetailDTO?,
  val replies: PaginatedRepliesDTO,
  val actionState: TopicActionStateDTO,
  val blacklist: WebBlacklistDTO,
)

internal data class PaginatedTopicsDTO(
  val items: List<TopicSummaryDTO>,
  val page: Int,
  val hasMore: Boolean,
  val source: String,
)

internal class JsonWriter(initialCapacity: Int = 4096) {
  private val sb = StringBuilder(initialCapacity)

  fun build(block: JsonWriter.() -> Unit): String {
    block()
    return sb.toString()
  }

  private fun appendStringLiteral(value: String) {
    sb.append('"')
    for (i in 0 until value.length) {
      when (val ch = value[i]) {
        '"' -> sb.append("\\\"")
        '\\' -> sb.append("\\\\")
        '\b' -> sb.append("\\b")
        '\u000C' -> sb.append("\\f")
        '\n' -> sb.append("\\n")
        '\r' -> sb.append("\\r")
        '\t' -> sb.append("\\t")
        else -> {
          if (ch.code < 0x20) {
            sb.append("\\u")
            val hex = ch.code.toString(16)
            for (pad in hex.length until 4) {
              sb.append('0')
            }
            sb.append(hex)
          } else {
            sb.append(ch)
          }
        }
      }
    }
    sb.append('"')
  }

  private inline fun writeObject(body: ObjectWriter.() -> Unit) {
    sb.append('{')
    val obj = ObjectWriter()
    obj.body()
    sb.append('}')
  }

  private inline fun <T> writeArray(items: List<T>, writeItem: (T) -> Unit) {
    sb.append('[')
    for (i in 0 until items.size) {
      if (i > 0) sb.append(',')
      writeItem(items[i])
    }
    sb.append(']')
  }

  private inner class ObjectWriter {
    private var first = true

    private fun prepareField(key: String) {
      if (!first) sb.append(',')
      first = false
      appendStringLiteral(key)
      sb.append(':')
    }

    fun field(key: String, value: String) {
      prepareField(key)
      appendStringLiteral(value)
    }

    fun fieldOpt(key: String, value: String?) {
      if (value == null) return
      prepareField(key)
      appendStringLiteral(value)
    }

    fun field(key: String, value: Int) {
      prepareField(key)
      sb.append(value)
    }

    fun fieldOpt(key: String, value: Int?) {
      if (value == null) return
      prepareField(key)
      sb.append(value)
    }

    fun field(key: String, value: Long) {
      prepareField(key)
      sb.append(value)
    }

    fun fieldOpt(key: String, value: Long?) {
      if (value == null) return
      prepareField(key)
      sb.append(value)
    }

    fun field(key: String, value: Boolean) {
      prepareField(key)
      sb.append(if (value) "true" else "false")
    }

    fun fieldOpt(key: String, value: Boolean?) {
      if (value == null) return
      prepareField(key)
      sb.append(if (value) "true" else "false")
    }

    fun fieldNull(key: String) {
      prepareField(key)
      sb.append("null")
    }

    inline fun fieldRaw(key: String, block: () -> Unit) {
      prepareField(key)
      block()
    }
  }

  fun writeTopicPagePayload(dto: TopicPagePayloadDTO) {
    writeObject {
      if (dto.detail == null) {
        fieldNull("detail")
      } else {
        fieldRaw("detail") { writeTopicDetail(dto.detail) }
      }
      fieldRaw("replies") { writePaginatedReplies(dto.replies) }
      fieldRaw("actionState") { writeTopicActionState(dto.actionState) }
      fieldRaw("blacklist") { writeBlacklist(dto.blacklist) }
    }
  }

  fun writePaginatedTopics(dto: PaginatedTopicsDTO) {
    writeObject {
      fieldRaw("items") { writeArray(dto.items) { writeTopicSummary(it) } }
      field("page", dto.page)
      field("hasMore", dto.hasMore)
      field("source", dto.source)
    }
  }

  private fun writeBlacklist(dto: WebBlacklistDTO) {
    writeObject {
      field("hasBlacklistMarker", dto.hasBlacklistMarker)
      fieldRaw("blockedMemberIds") {
        writeArray(dto.blockedMemberIds) { sb.append(it) }
      }
      fieldRaw("ignoredTopicIds") {
        writeArray(dto.ignoredTopicIds) { sb.append(it) }
      }
    }
  }

  private fun writeSupplement(dto: TopicSupplementDTO) {
    writeObject {
      field("id", dto.id)
      field("content", dto.content)
      fieldOpt("content_rendered", dto.contentRendered)
      field("created", dto.created)
      fieldOpt("createdText", dto.createdText)
    }
  }

  private fun writeMember(dto: TopicMemberDTO) {
    writeObject {
      fieldOpt("id", dto.id)
      field("username", dto.username)
      fieldOpt("avatar", dto.avatar)
      fieldOpt("isPro", dto.isPro)
      fieldOpt("proTier", dto.proTier)
    }
  }

  private fun writeNode(dto: TopicNodeDTO) {
    writeObject {
      field("name", dto.name)
      field("title", dto.title)
      fieldOpt("avatar", dto.avatar)
    }
  }

  private fun writeTopicSummary(dto: TopicSummaryDTO) {
    writeObject {
      field("id", dto.id)
      field("title", dto.title)
      fieldOpt("content", dto.content)
      fieldOpt("contentRendered", dto.contentRendered)
      fieldOpt("url", dto.url)
      field("replies", dto.replies)
      field("created", dto.created)
      fieldOpt("lastModified", dto.lastModified)
      fieldOpt("lastTouched", dto.lastTouched)
      fieldOpt("lastReplyBy", dto.lastReplyBy)
      if (dto.member != null) {
        fieldRaw("member") { writeMember(dto.member) }
      }
      if (dto.node != null) {
        fieldRaw("node") { writeNode(dto.node) }
      }
      fieldOpt("isPinned", dto.isPinned)
    }
  }

  private fun writeTopicDetail(dto: TopicDetailDTO) {
    writeObject {
      field("id", dto.id)
      field("title", dto.title)
      fieldOpt("content", dto.content)
      fieldOpt("contentRendered", dto.contentRendered)
      fieldOpt("url", dto.url)
      field("replies", dto.replies)
      field("created", dto.created)
      if (dto.member != null) {
        fieldRaw("member") { writeMember(dto.member) }
      }
      if (dto.node != null) {
        fieldRaw("node") { writeNode(dto.node) }
      }
      if (dto.supplements != null) {
        fieldRaw("supplements") { writeArray(dto.supplements) { writeSupplement(it) } }
      }
    }
  }

  private fun writeReplyStrip(dto: ReplyStripMetaDTO) {
    writeObject {
      fieldOpt("targetReplyId", dto.targetReplyId)
      fieldOpt("targetPage", dto.targetPage)
      field("who", dto.who)
      field("text", dto.text)
      fieldOpt("floor", dto.floor)
    }
  }

  private fun writeReplyChip(dto: ReplyChipRefDTO) {
    writeObject {
      field("targetReplyId", dto.targetReplyId)
      fieldOpt("targetPage", dto.targetPage)
      field("label", dto.label)
      fieldOpt("floor", dto.floor)
    }
  }

  private fun writeCrossPageParent(dto: ReplyCrossPageParentDTO) {
    writeObject {
      field("label", dto.label)
      fieldOpt("replyId", dto.replyId)
      fieldOpt("page", dto.page)
    }
  }

  private fun writeReplyQuote(dto: ReplyQuoteNodeDTO) {
    writeObject {
      fieldOpt("replyId", dto.replyId)
      fieldOpt("page", dto.page)
      field("username", dto.username)
      fieldOpt("floor", dto.floor)
      fieldOpt("timeText", dto.timeText)
      field("content", dto.content)
      fieldOpt("contentRendered", dto.contentRendered)
      if (dto.collapsedParent != null) {
        fieldRaw("collapsedParent") { writeReplyQuote(dto.collapsedParent) }
      }
      if (dto.crossPageParent != null) {
        fieldRaw("crossPageParent") { writeCrossPageParent(dto.crossPageParent) }
      }
    }
  }

  private fun writeReplyPreview(dto: ReplyPreviewDTO) {
    writeObject {
      field("id", dto.id)
      field("username", dto.username)
      fieldOpt("avatar", dto.avatar)
      fieldOpt("floor", dto.floor)
      fieldOpt("createdText", dto.createdText)
      field("content", dto.content)
      fieldOpt("contentRendered", dto.contentRendered)
    }
  }

  private fun writeReplyToLabel(dto: ReplyToLabelDTO) {
    writeObject {
      fieldOpt("targetReplyId", dto.targetReplyId)
      fieldOpt("targetPage", dto.targetPage)
      field("text", dto.text)
      fieldOpt("floor", dto.floor)
    }
  }

  private fun writeReply(dto: ReplyDTO) {
    writeObject {
      field("id", dto.id)
      field("content", dto.content)
      fieldOpt("contentRendered", dto.contentRendered)
      field("created", dto.created)
      fieldOpt("createdText", dto.createdText)
      fieldOpt("floor", dto.floor)
      fieldOpt("thanks", dto.thanks)
      field("thanked", dto.thanked)
      fieldRaw("member") { writeMember(dto.member) }
      fieldOpt("parentId", dto.parentId)
      fieldOpt("threadDepth", dto.threadDepth)
      fieldOpt("threadGroupRootId", dto.threadGroupRootId)
      fieldOpt("threadGroupOrphan", dto.threadGroupOrphan)
      fieldOpt("isTreeStraight", dto.isTreeStraight)
      fieldOpt("treeMoreLabel", dto.treeMoreLabel)
      if (dto.replyStrip != null) {
        fieldRaw("replyStrip") { writeReplyStrip(dto.replyStrip) }
      }
      if (dto.replyChip != null) {
        fieldRaw("replyChip") { writeReplyChip(dto.replyChip) }
      }
      if (dto.replyLineTo != null) {
        fieldRaw("replyLineTo") { writeReplyChip(dto.replyLineTo) }
      }
      if (dto.answeredBy != null) {
        fieldRaw("answeredBy") { writeArray(dto.answeredBy) { writeReplyChip(it) } }
      }
      if (dto.replyQuote != null) {
        fieldRaw("replyQuote") { writeReplyQuote(dto.replyQuote) }
      }
      if (dto.replyToLabel != null) {
        fieldRaw("replyToLabel") { writeReplyToLabel(dto.replyToLabel) }
      }
      fieldOpt("contentWithoutReplyAt", dto.contentWithoutReplyAt)
      fieldOpt("contentRenderedWithoutReplyAt", dto.contentRenderedWithoutReplyAt)
    }
  }

  private fun writePaginatedReplies(dto: PaginatedRepliesDTO) {
    writeObject {
      fieldRaw("items") { writeArray(dto.items) { writeReply(it) } }
      field("page", dto.page)
      field("hasMore", dto.hasMore)
      field("source", dto.source)
      fieldOpt("replyThreadStyle", dto.replyThreadStyle)
      if (dto.replyPreviews != null) {
        fieldRaw("replyPreviews") {
          writeObject {
            for ((k, v) in dto.replyPreviews) {
              fieldRaw(k) { writeReplyPreview(v) }
            }
          }
        }
      }
      fieldOpt("replyParentFieldName", dto.replyParentFieldName)
    }
  }

  private fun writeTopicActionState(dto: TopicActionStateDTO) {
    writeObject {
      fieldOpt("once", dto.once)
      field("isCollected", dto.isCollected)
      field("isThanked", dto.isThanked)
      fieldRaw("thankedReplyIds") {
        writeArray(dto.thankedReplyIds) { sb.append(it) }
      }
      fieldRaw("replyThanksMap") {
        writeObject {
          for ((k, v) in dto.replyThanksMap) {
            field(k, v)
          }
        }
      }
      fieldRaw("supplements") {
        writeArray(dto.supplements) { writeSupplement(it) }
      }
      field("canAppend", dto.canAppend)
    }
  }
}
