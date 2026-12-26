import ExpoModulesCore
import StoreKit
import UIKit

public final class V2PalStoreProductModule: Module {
  private var activeCoordinator: StoreProductCoordinator?

  public func definition() -> ModuleDefinition {
    Name("V2PalStoreProduct")

    AsyncFunction("presentStoreProduct") { [weak self] (appId: String, promise: Promise) in
      guard let numericId = Int64(appId.trimmingCharacters(in: .whitespacesAndNewlines)), numericId > 0 else {
        promise.resolve(false)
        return
      }

      Task { @MainActor [weak self] in
        guard let self, self.activeCoordinator == nil, let presenter = self.topViewController() else {
          promise.resolve(false)
          return
        }

        let coordinator = StoreProductCoordinator(
          appId: NSNumber(value: numericId),
          onPresentResult: { presented in
            promise.resolve(presented)
          },
          onFinished: { [weak self] in
            self?.activeCoordinator = nil
          }
        )

        self.activeCoordinator = coordinator
        coordinator.start(from: presenter)
      }
    }
  }

  @MainActor
  private func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .filter { $0.activationState == .foregroundActive }

    let keyWindow = scenes
      .flatMap { $0.windows }
      .first { $0.isKeyWindow } ?? scenes.first?.windows.first

    var current = keyWindow?.rootViewController
    while let presented = current?.presentedViewController {
      current = presented
    }
    return current
  }
}

@MainActor
private final class StoreProductCoordinator: NSObject, SKStoreProductViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  private static let loadTimeoutSeconds: UInt64 = 8

  private let appId: NSNumber
  private var onPresentResult: ((Bool) -> Void)?
  private var onFinished: (() -> Void)?
  private weak var storeVC: SKStoreProductViewController?
  private var timeoutTask: Task<Void, Never>?
  private var didResolvePresent = false
  private var didFinish = false

  init(
    appId: NSNumber,
    onPresentResult: @escaping (Bool) -> Void,
    onFinished: @escaping () -> Void
  ) {
    self.appId = appId
    self.onPresentResult = onPresentResult
    self.onFinished = onFinished
    super.init()
  }

  func start(from presenter: UIViewController) {
    let controller = SKStoreProductViewController()
    controller.delegate = self
    controller.presentationController?.delegate = self
    self.storeVC = controller

    timeoutTask = Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: Self.loadTimeoutSeconds * 1_000_000_000)
      guard let self, !self.didResolvePresent else { return }
      self.resolvePresent(false)
      self.finish()
    }

    controller.loadProduct(withParameters: [SKStoreProductParameterITunesItemIdentifier: appId]) { [weak self, weak presenter, weak controller] loaded, _ in
      Task { @MainActor [weak self, weak presenter, weak controller] in
        guard let self, !self.didResolvePresent else { return }
        self.timeoutTask?.cancel()
        self.timeoutTask = nil

        guard loaded, let presenter, let controller, presenter.presentedViewController == nil else {
          self.resolvePresent(false)
          self.finish()
          return
        }

        presenter.present(controller, animated: true) {
          self.resolvePresent(true)
        }
      }
    }
  }

  nonisolated func productViewControllerDidFinish(_ viewController: SKStoreProductViewController) {
    Task { @MainActor [weak self, weak viewController] in
      viewController?.dismiss(animated: true) { [weak self] in
        self?.finish()
      }
    }
  }

  nonisolated func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    Task { @MainActor [weak self] in
      self?.finish()
    }
  }

  private func resolvePresent(_ presented: Bool) {
    guard !didResolvePresent else { return }
    didResolvePresent = true
    let callback = onPresentResult
    onPresentResult = nil
    callback?(presented)
  }

  private func finish() {
    guard !didFinish else { return }
    didFinish = true
    timeoutTask?.cancel()
    timeoutTask = nil
    storeVC = nil
    let callback = onFinished
    onFinished = nil
    callback?()
  }
}
