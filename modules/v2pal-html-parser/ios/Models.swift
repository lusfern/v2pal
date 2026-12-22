import Foundation

struct WebBlacklistDTO: Encodable {
  let hasBlacklistMarker: Bool
  let blockedMemberIds: [Int]
  let ignoredTopicIds: [Int]
}

struct TopicSupplementDTO: Encodable {
  let id: Int
  let content: String
  let content_rendered: String?
  let created: Int
  let createdText: String?
}

struct TopicMemberDTO: Encodable {
  let id: Int?
  let username: String
  let avatar: String?
  let isPro: Bool?
  let proTier: Int?
}

struct TopicNodeDTO: Encodable {
  let name: String
  let title: String
  let avatar: String?
}

struct TopicSummaryDTO: Encodable {
  let id: Int
  let title: String
  let content: String?
  let contentRendered: String?
  let url: String?
  let replies: Int
  let created: Int
  let lastModified: Int?
  let lastTouched: Int?
  let lastReplyBy: String?
  let member: TopicMemberDTO?
  let node: TopicNodeDTO?
  let isPinned: Bool?
}

struct TopicDetailDTO: Encodable {
  let id: Int
  let title: String
  let content: String?
  let contentRendered: String?
  let url: String?
  let replies: Int
  let created: Int
  let member: TopicMemberDTO?
  let node: TopicNodeDTO?
  let supplements: [TopicSupplementDTO]?
}

struct ReplyStripMetaDTO: Encodable {
  let targetReplyId: Int?
  let targetPage: Int?
  let who: String
  let text: String
  let floor: Int?
}

struct ReplyChipRefDTO: Encodable {
  let targetReplyId: Int
  let targetPage: Int?
  let label: String
  let floor: Int?
}

struct ReplyCrossPageParentDTO: Encodable {
  let label: String
  let replyId: Int?
  let page: Int?
}

final class ReplyQuoteNodeDTO: Encodable {
  let replyId: Int?
  let page: Int?
  let username: String
  let floor: Int?
  let timeText: String?
  let content: String
  let contentRendered: String?
  let collapsedParent: ReplyQuoteNodeDTO?
  let crossPageParent: ReplyCrossPageParentDTO?

  init(
    replyId: Int?,
    page: Int?,
    username: String,
    floor: Int?,
    timeText: String?,
    content: String,
    contentRendered: String?,
    collapsedParent: ReplyQuoteNodeDTO?,
    crossPageParent: ReplyCrossPageParentDTO?
  ) {
    self.replyId = replyId
    self.page = page
    self.username = username
    self.floor = floor
    self.timeText = timeText
    self.content = content
    self.contentRendered = contentRendered
    self.collapsedParent = collapsedParent
    self.crossPageParent = crossPageParent
  }
}

struct ReplyPreviewDTO: Encodable {
  let id: Int
  let username: String
  let avatar: String?
  let floor: Int?
  let createdText: String?
  let content: String
  let contentRendered: String?
}

struct ReplyToLabelDTO: Encodable {
  let targetReplyId: Int?
  let targetPage: Int?
  let text: String
  let floor: Int?
}

struct ReplyDTO: Encodable {
  let id: Int
  let content: String
  let contentRendered: String?
  let created: Int
  let createdText: String?
  let floor: Int?
  let thanks: Int?
  let thanked: Bool
  let member: TopicMemberDTO
  var parentId: Int?
  var threadDepth: Int?
  var threadGroupRootId: Int?
  var threadGroupOrphan: Bool?
  let isTreeStraight: Bool?
  let treeMoreLabel: String?
  let replyStrip: ReplyStripMetaDTO?
  let replyChip: ReplyChipRefDTO?
  let replyLineTo: ReplyChipRefDTO?
  let answeredBy: [ReplyChipRefDTO]?
  let replyQuote: ReplyQuoteNodeDTO?
  let replyToLabel: ReplyToLabelDTO?
  let contentWithoutReplyAt: String?
  let contentRenderedWithoutReplyAt: String?
}

struct PaginatedRepliesDTO: Encodable {
  let items: [ReplyDTO]
  let page: Int
  let hasMore: Bool
  let source: String
  let replyThreadStyle: String?
  let replyPreviews: [String: ReplyPreviewDTO]?
  let replyParentFieldName: String?
}

struct TopicActionStateDTO: Encodable {
  let once: String?
  let isCollected: Bool
  let isThanked: Bool
  let thankedReplyIds: [Int]
  let replyThanksMap: [String: Int]
  let supplements: [TopicSupplementDTO]
  let canAppend: Bool
}

struct TopicPagePayloadDTO: Encodable {
  let detail: TopicDetailDTO?
  let replies: PaginatedRepliesDTO
  let actionState: TopicActionStateDTO
  let blacklist: WebBlacklistDTO
}

struct PaginatedTopicsDTO: Encodable {
  let items: [TopicSummaryDTO]
  let page: Int
  let hasMore: Bool
  let source: String
}
