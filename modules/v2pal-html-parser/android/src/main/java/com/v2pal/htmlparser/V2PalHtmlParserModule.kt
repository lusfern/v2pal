package com.v2pal.htmlparser

import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class V2PalHtmlParserModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("V2PalHtmlParser")

    AsyncFunction("parseTopicPageJson") Coroutine { html: String, topicId: Int, page: Int ->
      withContext(Dispatchers.Default) {
        TopicPageParser.parseToJson(html = html, topicId = topicId, page = page)
      }
    }

    AsyncFunction("parseWebTopicsJson") Coroutine {
      html: String,
      page: Int,
      defaultNodeName: String?,
      defaultNodeTitle: String?,
      ->
      withContext(Dispatchers.Default) {
        WebTopicsParser.parseToJson(
          html = html,
          page = page,
          defaultNodeName = defaultNodeName,
          defaultNodeTitle = defaultNodeTitle,
        )
      }
    }
  }
}
