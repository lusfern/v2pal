import Foundation
import SDWebImage
import UIKit

private final class EchImageOperation: NSObject, SDWebImageOperation, @unchecked Sendable {
  private let lock = NSLock()
  private var _cancelled = false
  private var cancelHandler: (() -> Void)?

  var isCancelled: Bool {
    lock.withLock { _cancelled }
  }

  func setCancelHandler(_ handler: @escaping () -> Void) {
    let alreadyCancelled: Bool = lock.withLock {
      if _cancelled {
        return true
      }
      cancelHandler = handler
      return false
    }
    if alreadyCancelled {
      handler()
    }
  }

  func cancel() {
    let handler: (() -> Void)? = lock.withLock {
      if _cancelled { return nil }
      _cancelled = true
      let current = cancelHandler
      cancelHandler = nil
      return current
    }
    handler?()
  }
}

private struct EchImageSubscriber: @unchecked Sendable {
  let operation: EchImageOperation
  let options: SDWebImageOptions
  let context: [SDWebImageContextOption: Any]?
  let completed: SDImageLoaderCompletedBlock?
}

private final class InFlightImageDownload: @unchecked Sendable {
  var subscribers: [UUID: EchImageSubscriber] = [:]
  var cancelNetwork: (() -> Void)?
  var cancelledBeforeStart = false
}

final class EchImageLoader: NSObject, SDImageLoader, @unchecked Sendable {
  private let isEnabled: () -> Bool
  private let sessionProvider: () throws -> EchSession
  private let lock = NSLock()
  private var inFlight: [String: InFlightImageDownload] = [:]

  init(isEnabled: @escaping () -> Bool, sessionProvider: @escaping () throws -> EchSession) {
    self.isEnabled = isEnabled
    self.sessionProvider = sessionProvider
    super.init()
  }

  private func shouldHandle(_ url: URL?) -> Bool {
    guard isEnabled(), let url else { return false }
    return EchHTTP.isAllowedURL(url)
  }

  func canRequestImage(for url: URL?) -> Bool {
    shouldHandle(url)
  }

  func canRequestImage(
    for url: URL?,
    options: SDWebImageOptions,
    context: [SDWebImageContextOption: Any]?
  ) -> Bool {
    shouldHandle(url)
  }

  private func cancelSubscriber(key: String, subscriberId: UUID) {
    let cancelNetwork: (() -> Void)? = lock.withLock {
      guard let entry = inFlight[key] else { return nil }
      entry.subscribers.removeValue(forKey: subscriberId)
      guard entry.subscribers.isEmpty else { return nil }
      inFlight.removeValue(forKey: key)
      if let cancel = entry.cancelNetwork {
        entry.cancelNetwork = nil
        return cancel
      }
      entry.cancelledBeforeStart = true
      return nil
    }
    cancelNetwork?()
  }

  func requestImage(
    with url: URL?,
    options: SDWebImageOptions,
    context: [SDWebImageContextOption: Any]?,
    progress progressBlock: SDImageLoaderProgressBlock?,
    completed completedBlock: SDImageLoaderCompletedBlock?
  ) -> SDWebImageOperation? {
    guard let url, shouldHandle(url) else {
      let error = NSError(
        domain: "V2PalEchImageLoader",
        code: NSURLErrorUnsupportedURL,
        userInfo: [NSLocalizedDescriptionKey: "URL is not eligible for ECH image loading"]
      )
      completedBlock?(nil, nil, error, true)
      return nil
    }

    let key = url.absoluteString
    let subscriberId = UUID()
    let operation = EchImageOperation()
    let subscriber = EchImageSubscriber(
      operation: operation,
      options: options,
      context: context,
      completed: completedBlock
    )

    let (entry, shouldStartNetwork): (InFlightImageDownload, Bool) = lock.withLock {
      if let existing = inFlight[key] {
        existing.subscribers[subscriberId] = subscriber
        return (existing, false)
      }
      let created = InFlightImageDownload()
      created.subscribers[subscriberId] = subscriber
      inFlight[key] = created
      return (created, true)
    }

    operation.setCancelHandler { [weak self] in
      self?.cancelSubscriber(key: key, subscriberId: subscriberId)
    }

    guard shouldStartNetwork else {
      return operation
    }

    let session: EchSession
    do {
      session = try sessionProvider()
    } catch {
      let pending = removeAllSubscribers(key: key, expected: entry)
      for sub in pending where !sub.operation.isCancelled {
        sub.completed?(nil, nil, error, true)
      }
      return operation
    }

    let cancelTask = session.submitImage(
      url: key,
      headers: ["Accept": "image/*,*/*;q=0.8"]
    ) { [weak self] result in
      guard let self else { return }
      let pending = self.removeAllSubscribers(key: key, expected: entry)
      let active = pending.filter { !$0.operation.isCancelled }
      if active.isEmpty { return }

      switch result {
      case .failure(let error):
        for sub in active where !sub.operation.isCancelled {
          sub.completed?(nil, nil, error, true)
        }
      case .success(let response):
        guard let status = response["status"] as? Int, (200..<300).contains(status) else {
          let code = (response["status"] as? Int) ?? NSURLErrorBadServerResponse
          let error = NSError(
            domain: "V2PalEchImageLoader",
            code: code,
            userInfo: [NSLocalizedDescriptionKey: "ECH image request failed with HTTP \(code)"]
          )
          for sub in active where !sub.operation.isCancelled {
            sub.completed?(nil, nil, error, true)
          }
          return
        }
        guard let encoded = response["data"] as? String,
              let imageData = Data(base64Encoded: encoded),
              !imageData.isEmpty
        else {
          let error = NSError(
            domain: "V2PalEchImageLoader",
            code: NSURLErrorCannotDecodeRawData,
            userInfo: [NSLocalizedDescriptionKey: "ECH image response body is empty or invalid"]
          )
          for sub in active where !sub.operation.isCancelled {
            sub.completed?(nil, nil, error, true)
          }
          return
        }
        for sub in active where !sub.operation.isCancelled {
          let decoded = SDImageLoaderDecodeImageData(imageData, url, sub.options, sub.context)
          if sub.operation.isCancelled { continue }
          if let decoded {
            sub.completed?(decoded, imageData, nil, true)
          } else {
            let error = NSError(
              domain: "V2PalEchImageLoader",
              code: NSURLErrorCannotDecodeContentData,
              userInfo: [NSLocalizedDescriptionKey: "Failed to decode ECH image data"]
            )
            sub.completed?(nil, nil, error, true)
          }
        }
      }
    }

    let shouldCancelImmediately: Bool = lock.withLock {
      if entry.cancelledBeforeStart || inFlight[key] !== entry {
        return true
      }
      entry.cancelNetwork = cancelTask
      return false
    }
    if shouldCancelImmediately {
      cancelTask()
    }

    return operation
  }

  private func removeAllSubscribers(
    key: String,
    expected: InFlightImageDownload
  ) -> [EchImageSubscriber] {
    lock.withLock {
      guard inFlight[key] === expected else { return [] }
      inFlight.removeValue(forKey: key)
      let subs = Array(expected.subscribers.values)
      expected.subscribers.removeAll()
      expected.cancelNetwork = nil
      return subs
    }
  }

  func shouldBlockFailedURL(with url: URL, error: Error) -> Bool {
    false
  }

  func shouldBlockFailedURL(
    with url: URL,
    error: Error,
    options: SDWebImageOptions,
    context: [SDWebImageContextOption: Any]?
  ) -> Bool {
    false
  }
}
