package com.v2pal.htmlparser

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.Locale

class HtmlParserParityRunnerTest {
  private data class TopicFixture(val file: String, val topicId: Int, val page: Int)

  private fun resolveFixturesDir(): File {
    val prop = System.getProperty("v2pal.fixturesDir")?.trim().orEmpty()
    if (prop.isNotEmpty()) {
      val f = File(prop)
      if (f.isDirectory) return f
    }
    val candidates = listOf(
      File("scripts/html-parser-fixtures"),
      File("../scripts/html-parser-fixtures"),
      File("../../scripts/html-parser-fixtures"),
      File("../../../scripts/html-parser-fixtures"),
      File("../../../../scripts/html-parser-fixtures"),
    )
    return candidates.firstOrNull { it.isDirectory }
      ?: error("Cannot locate scripts/html-parser-fixtures from cwd=${File(".").absolutePath}")
  }

  @Test
  fun runFixturesAndBenchmark() {
    val fixturesDir = resolveFixturesDir()
    val outDirProp = System.getProperty("v2pal.outDir")?.trim().orEmpty()
    val outDir = if (outDirProp.isNotEmpty()) File(outDirProp).apply { mkdirs() } else null
    val benchIters = System.getProperty("v2pal.benchIters")?.trim()?.toIntOrNull()?.coerceAtLeast(1) ?: 1

    val topicFixtures = listOf(
      TopicFixture("topic-flat-100.html", 1100001, 1),
      TopicFixture("topic-thread-strip.html", 200001, 1),
      TopicFixture("topic-thread-badge.html", 200002, 1),
      TopicFixture("topic-thread-nested.html", 200003, 1),
      TopicFixture("topic-thread-tree.html", 200004, 1),
      TopicFixture("topic-thread-lines.html", 200005, 1),
      TopicFixture("topic-thread-quote.html", 200006, 1),
    )

    for (fx in topicFixtures) {
      val html = File(fixturesDir, fx.file).readText(Charsets.UTF_8)
      val payload = TopicPageParser.parse(html = html, topicId = fx.topicId, page = fx.page)
      assertTrue("Expected replies in ${fx.file}", payload.replies.items.isNotEmpty())
      val json = V2exHtmlUtils.encodeTopicPageJson(payload)
      assertTrue("Expected valid JSON object for ${fx.file}", json.startsWith("{") && json.endsWith("}"))
      if (outDir != null) {
        File(outDir, "${fx.file}.json").writeText(json, Charsets.UTF_8)
      }
    }

    val feedHtml = File(fixturesDir, "feed-tab-all.html").readText(Charsets.UTF_8)
    val feedPayload = WebTopicsParser.parse(
      html = feedHtml,
      page = 1,
      defaultNodeName = null,
      defaultNodeTitle = null,
    )
    assertTrue("Expected items in feed-tab-all.html", feedPayload.items.isNotEmpty())
    val feedJson = V2exHtmlUtils.encodePaginatedTopicsJson(feedPayload)
    assertTrue("Expected valid JSON for feed-tab-all.html", feedJson.startsWith("{") && feedJson.endsWith("}"))
    if (outDir != null) {
      File(outDir, "feed-tab-all.html.json").writeText(feedJson, Charsets.UTF_8)
    }

    if (benchIters > 1) {
      val benchHtml = File(fixturesDir, "topic-flat-100.html").readText(Charsets.UTF_8)
      repeat(5) {
        TopicPageParser.parseToJson(html = benchHtml, topicId = 1100001, page = 1)
      }
      val startNs = System.nanoTime()
      repeat(benchIters) {
        TopicPageParser.parseToJson(html = benchHtml, topicId = 1100001, page = 1)
      }
      val elapsedMs = (System.nanoTime() - startNs) / 1_000_000.0
      val perOpMs = elapsedMs / benchIters
      val benchLine = String.format(Locale.US, "BENCH_KOTLIN_MS=%.3f", perOpMs)
      System.err.println(benchLine)
      if (outDir != null) {
        File(outDir, "bench.txt").writeText("$benchLine\n", Charsets.UTF_8)
      }
    }
  }
}
