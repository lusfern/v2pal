import ExpoModulesCore
import UIKit

public class TabBarScrollSyncModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TabBarScrollSync")

    Function("syncActiveScrollView") {
      DispatchQueue.main.async {
        Self.syncActiveScrollViewOnMain()
      }
    }
  }

  @MainActor
  private static func syncActiveScrollViewOnMain() {
    guard #available(iOS 15.0, *) else {
      return
    }

    guard let window = activeKeyWindow(), let rootVC = window.rootViewController else {
      return
    }

    guard let tabBarController = findTabBarController(from: rootVC) else {
      return
    }

    if #available(iOS 18.0, *) {
      guard !tabBarController.isTabBarHidden else {
        return
      }
    } else {
      guard !tabBarController.tabBar.isHidden else {
        return
      }
    }

    guard let selectedVC = tabBarController.selectedViewController else {
      return
    }

    let navVC = findNavigationController(from: selectedVC)
    if let navVC, navVC.viewControllers.count > 1 {
      return
    }

    let activeScreenVC = navVC?.topViewController ?? selectedVC
    guard let rootView = activeScreenVC.view else {
      return
    }

    guard let targetScrollView = findPrimaryVerticalScrollView(in: rootView, window: window) else {
      return
    }

    activeScreenVC.setContentScrollView(targetScrollView, for: .bottom)
    if selectedVC !== activeScreenVC {
      selectedVC.setContentScrollView(targetScrollView, for: .bottom)
    }
  }

  @MainActor
  private static func activeKeyWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .filter { $0.activationState == .foregroundActive }

    return scenes
      .flatMap { $0.windows }
      .first { $0.isKeyWindow } ?? scenes.first?.windows.first
  }

  @MainActor
  private static func findTabBarController(from viewController: UIViewController) -> UITabBarController? {
    if let tabBarController = viewController as? UITabBarController {
      return tabBarController
    }
    for child in viewController.children {
      if let found = findTabBarController(from: child) {
        return found
      }
    }
    return nil
  }

  @MainActor
  private static func findNavigationController(from viewController: UIViewController) -> UINavigationController? {
    if let navVC = viewController as? UINavigationController {
      return navVC
    }
    for child in viewController.children {
      if let found = findNavigationController(from: child) {
        return found
      }
    }
    return nil
  }

  @MainActor
  private static func findPrimaryVerticalScrollView(in rootView: UIView, window: UIWindow) -> UIScrollView? {
    var candidates: [(scrollView: UIScrollView, rect: CGRect)] = []
    collectCandidateScrollViews(from: rootView, window: window, into: &candidates)

    if candidates.isEmpty {
      return nil
    }

    let candidateSet = Set(candidates.map { ObjectIdentifier($0.scrollView) })
    let leafCandidates = candidates.filter { entry in
      var hasDescendantCandidate = false
      for other in candidates where other.scrollView !== entry.scrollView {
        if other.scrollView.isDescendant(of: entry.scrollView) && candidateSet.contains(ObjectIdentifier(other.scrollView)) {
          hasDescendantCandidate = true
          break
        }
      }
      return !hasDescendantCandidate
    }

    let pool = leafCandidates.isEmpty ? candidates : leafCandidates
    let windowMidX = window.bounds.midX

    return pool.min { lhs, rhs in
      let lhsDist = abs(lhs.rect.midX - windowMidX)
      let rhsDist = abs(rhs.rect.midX - windowMidX)
      if abs(lhsDist - rhsDist) > 1.0 {
        return lhsDist < rhsDist
      }
      let lhsArea = lhs.rect.width * lhs.rect.height
      let rhsArea = rhs.rect.width * rhs.rect.height
      return lhsArea > rhsArea
    }?.scrollView
  }

  @MainActor
  private static func collectCandidateScrollViews(
    from view: UIView,
    window: UIWindow,
    into results: inout [(scrollView: UIScrollView, rect: CGRect)]
  ) {
    guard !view.isHidden, view.alpha > 0.01 else {
      return
    }

    if let scrollView = view as? UIScrollView, scrollView.window != nil {
      if !isHorizontalOnlyScrollView(scrollView) {
        let rectInWindow = scrollView.convert(scrollView.bounds, to: window)
        let visibleRect = rectInWindow.intersection(window.bounds)
        if !visibleRect.isNull,
           visibleRect.width >= window.bounds.width * 0.45,
           visibleRect.height >= window.bounds.height * 0.30 {
          results.append((scrollView: scrollView, rect: visibleRect))
        }
      }
    }

    for subview in view.subviews {
      collectCandidateScrollViews(from: subview, window: window, into: &results)
    }
  }

  @MainActor
  private static func isHorizontalOnlyScrollView(_ scrollView: UIScrollView) -> Bool {
    if let collectionView = scrollView as? UICollectionView,
       let flowLayout = collectionView.collectionViewLayout as? UICollectionViewFlowLayout,
       flowLayout.scrollDirection == .horizontal {
      return true
    }
    let isHorizontallyScrollable = scrollView.contentSize.width > scrollView.bounds.width + 1
    let isNotVerticallyScrollable = scrollView.contentSize.height <= scrollView.bounds.height + 1
    return isHorizontallyScrollable && isNotVerticallyScrollable && !scrollView.alwaysBounceVertical
  }
}
