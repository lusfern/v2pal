import CloudKit
import ExpoModulesCore
import UIKit

private let subscriptionID = "v2pal-preferences-v1"
private let cloudChange = Notification.Name("V2PalCloudChange")

// Keep the background fetch alive until JS has reconciled, including a cold start.
// Several coalesced notifications can be acknowledged by one read.
public final class CloudChangeSubscriber: ExpoAppDelegateSubscriber {
  private static var waiting: [Int: (UIBackgroundFetchResult) -> Void] = [:]
  private static var sequence = 0

  public func application(
    _ application: UIApplication,
    didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    guard let payload = userInfo as? [String: Any],
          CKNotification(fromRemoteNotificationDictionary: payload)?.subscriptionID == subscriptionID else {
      completionHandler(.noData)
      return
    }
    Self.sequence += 1
    let id = Self.sequence
    Self.waiting[id] = completionHandler
    NotificationCenter.default.post(name: cloudChange, object: nil)
    DispatchQueue.main.asyncAfter(deadline: .now() + 23) {
      Self.waiting.removeValue(forKey: id)?(.noData)
    }
  }

  static func finish(through id: Int, changed: Bool) {
    for key in waiting.keys.filter({ $0 <= id }) {
      waiting.removeValue(forKey: key)?(changed ? .newData : .noData)
    }
  }

  static var pending: Int { waiting.keys.max() ?? 0 }
}


public final class V2PalCloudModule: Module {
  private var observer: NSObjectProtocol?
  private let recordID = CKRecord.ID(recordName: "preferences-v1")

  private func fetch(_ database: CKDatabase) async throws -> CKRecord? {
    do {
      return try await database.record(for: recordID)
    } catch let error as CKError where error.code == .unknownItem {
      return nil
    }
  }

  public func definition() -> ModuleDefinition {
    Name("V2PalCloud")

    Events("onCloudChange")
    OnStartObserving { [weak self] in
      guard let self else { return }
      self.observer = NotificationCenter.default.addObserver(
        forName: cloudChange, object: nil, queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onCloudChange", ["id": CloudChangeSubscriber.pending])
      }
    }
    OnStopObserving {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
      self.observer = nil
    }

    AsyncFunction("pendingChange") { () -> Int in
      CloudChangeSubscriber.pending
    }.runOnQueue(.main)
    AsyncFunction("finishChange") { (id: Int, changed: Bool) in
      CloudChangeSubscriber.finish(through: id, changed: changed)
    }.runOnQueue(.main)

    AsyncFunction("subscribeChanges") { (owner: String) async throws -> Bool in
      let container = CKContainer(identifier: "iCloud.com.lusitong.v2pal")
      guard try await container.userRecordID().recordName == owner else { return false }
      await MainActor.run { UIApplication.shared.registerForRemoteNotifications() }
      let db = container.privateCloudDatabase
      do {
        _ = try await db.subscription(for: subscriptionID)
      } catch let error as CKError where error.code == .unknownItem {
        let sub = CKQuerySubscription(
          recordType: "V2PalSettings", predicate: NSPredicate(value: true),
          subscriptionID: subscriptionID,
          options: [.firesOnRecordCreation, .firesOnRecordUpdate, .firesOnRecordDeletion]
        )
        let info = CKSubscription.NotificationInfo()
        info.shouldSendContentAvailable = true
        sub.notificationInfo = info
        _ = try await db.save(sub)
      }
      return true
    }

    // Reads return the opaque account and revision. Both must still match on write.
    AsyncFunction("exchangeV2") { (owner: String, tag: String, payload: String?, secrets: [String: String]) async throws -> [String: String] in
      let container = CKContainer(identifier: "iCloud.com.lusitong.v2pal")
      do {
        guard try await container.accountStatus() == .available else {
          return ["error": "account"]
        }
        let current = try await container.userRecordID().recordName
        guard owner.isEmpty || current == owner else { return ["error": "changed"] }
        let database = container.privateCloudDatabase
        let record = try await self.fetch(database)
        let revision = record?.recordChangeTag ?? ""
        // Production CloudKit Schema contract: V2PalSettings (payload + encrypted protectedKeys).
        // Ordinary preferences belong inside the `payload` JSON and do not require Schema changes.
        // Adding a new RecordType, top-level field, or encrypted key requires writing it in Development
        // and deploying Schema changes to Production in CloudKit Console before TestFlight/App Store
        // builds (enforced by scripts/check-cloudkit-schema.mjs).
        let protectedKeys = ["imgurID", "apiTokens"]
        guard let payload else {
          var result = [
            "owner": current, "tag": revision,
            "payload": record?["payload"] as? String ?? "",
          ]
          for key in protectedKeys where secrets[key] != nil {
            result[key] = record?.encryptedValues[key] as? String ?? ""
          }
          return result
        }
        guard revision == tag else { return ["error": "conflict"] }
        guard payload.utf8.count < 950_000 else { return ["error": "size"] }
        let next = record ?? CKRecord(recordType: "V2PalSettings", recordID: self.recordID)
        next["payload"] = payload as CKRecordValue
        // Only modify explicitly selected fields. An empty value removes the encrypted field.
        for key in protectedKeys {
          if let value = secrets[key] {
            next.encryptedValues[key] = value.isEmpty ? nil : value as CKRecordValue
          }
        }
        let saved = try await database.save(next)
        return ["tag": saved.recordChangeTag ?? ""]
      } catch let error as CKError {
        switch error.code {
        case .serverRecordChanged: return ["error": "conflict"]
        case .notAuthenticated: return ["error": "account"]
        case .quotaExceeded: return ["error": "quota"]
        case .networkFailure, .networkUnavailable, .serviceUnavailable, .requestRateLimited:
          return ["error": "network", "retry": String(error.retryAfterSeconds ?? 30)]
        default: return ["error": "cloud", "code": String(error.code.rawValue)]
        }
      }
    }
  }
}
