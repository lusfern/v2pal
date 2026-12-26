import ExpoModulesCore
import Foundation
import WidgetKit

public final class V2PalWidgetStatusModule: Module {
  public func definition() -> ModuleDefinition {
    Name("V2PalWidgetStatus")

    AsyncFunction("getInstalledWidgets") { (widgetNames: [String]) async throws -> [String] in
      let requestedKinds = Set(
        widgetNames
          .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
          .filter { !$0.isEmpty }
      )

      let installedKinds: [String] = try await withCheckedThrowingContinuation { continuation in
        WidgetCenter.shared.getCurrentConfigurations { result in
          switch result {
          case .success(let infos):
            let kinds = infos.map(\.kind)
            continuation.resume(returning: kinds)
          case .failure(let error):
            continuation.resume(throwing: error)
          }
        }
      }

      if requestedKinds.isEmpty {
        return Array(Set(installedKinds)).sorted()
      }

      let matched = Set(installedKinds.filter { requestedKinds.contains($0) })
      return Array(matched).sorted()
    }

    Function("cacheSharedHotTopics") { (topics: [[String: Any]]) in
      guard !topics.isEmpty,
            let suite = Bundle.main.object(forInfoDictionaryKey: "ExpoWidgetsAppGroupIdentifier") as? String,
            !suite.isEmpty,
            let defaults = UserDefaults(suiteName: suite) else {
        return
      }
      let payload: [String: Any] = [
        "timestampMs": Int(Date().timeIntervalSince1970 * 1000),
        "topics": Array(topics.prefix(10)),
      ]
      defaults.set(payload, forKey: "__v2pal_shared_hot_topics_v1")
    }
  }
}
