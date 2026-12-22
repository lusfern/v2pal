import { createContext } from 'react';

/**
 * Controls whether iOS ReplyMoreMenu mounts its native SwiftUI Host immediately.
 * Defaults to `true` so standalone usages work out of the box; TopicDetailContent sets it to
 * `false` during the initial push transition to avoid creating a batch of UIHostingControllers
 * on the first frame.
 */
export const ReplyMenuReadyContext = createContext(true);
