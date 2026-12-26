import type {
  Cinema3DActionEvent,
  Cinema3DActionId,
  Cinema3DAvatarConfig,
  Cinema3DParticipant,
  Cinema3DPoseId,
  Cinema3DRoomSession,
  Cinema3DRoomType,
  Cinema3DTheme,
} from './cinema3d.ts';

export type VoiceMode = 'text' | 'voice';
export type AppRoomTab = 'video' | 'chat' | 'beta';
export type NetworkConnectionMode = 'host' | 'lan';

export interface AppUserPresence {
  id: string;
  nickname: string;
  networkMode: NetworkConnectionMode;
  lanGroupHash: string;
  activeTab: AppRoomTab;
  inVideoRoomId?: string | null;
  joinedAt: number;
}

export type BetaVideoProvider = 'youtube' | 'rutube';

export interface YouTubeTrack {
  id: string;
  provider?: BetaVideoProvider;
  videoId: string;
  title: string;
  author?: string;
  thumbnailUrl?: string;
  url: string;
  addedBy: string;
  addedAt: number;
}

export interface AdWaitUser {
  userId: string;
  nickname: string;
}

export interface YouTubePlaybackState {
  isPlaying: boolean;
  currentTime: number;
  lastUpdatedServerTime: number;
}

export interface YouTubeRoomState {
  code: string;
  users: AppUserPresence[];
  playlist: YouTubeTrack[];
  currentTrackIndex: number;
  playbackState: YouTubePlaybackState;
  messages: ChatMessage[];
  adWaitUsers?: AdWaitUser[];
}

export interface GlobalP2POfferPayload {
  transferId: string;
  fileName: string;
  size: number;
  mimeType: string;
}

export interface GlobalP2PIncomingOffer extends GlobalP2POfferPayload {
  fromUserId: string;
  fromNickname: string;
}

export interface GlobalP2PDecisionPayload {
  transferId: string;
  accepted: boolean;
  reason?: string;
}

export interface User {
  id: string;          // Socket.id
  nickname: string;
  prefix?: string;
  isHost: boolean;
  isBuffering: boolean;
  joinedAt: number;
  currentTime?: number;
  voiceMode?: VoiceMode;
  isMicOn?: boolean;
  isSpeaking?: boolean;
  localReadyTrackIds?: string[];
  localMismatchTrackIds?: string[];
  p2pSeedTrackIds?: string[];
}

export interface PlaylistItem {
  id: string;          // UUID
  originalName: string;
  filename: string;    // Имя на диске сервера (пусто для local-only / p2p)
  size: number;
  mimeType: string;
  duration?: number;
  url?: string;
  sourceMode?: 'server' | 'local' | 'p2p';
  fingerprint?: string;
}

export interface LocalTrackInput {
  id?: string;
  originalName: string;
  size: number;
  mimeType: string;
  duration?: number;
  fingerprint?: string;
}

export interface DrawPointInput {
  x: number;
  y: number;
}

export interface DrawStrokePacket {
  strokeId: string;
  userId: string;
  nickname: string;
  color: string;
  points: DrawPointInput[];
}

export interface P2PSignalPayload {
  type: 'offer' | 'answer' | 'ice-candidate';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface RoomPlaybackState {
  isPlaying: boolean;
  currentTime: number;
  lastUpdatedServerTime: number;
  isSystemPausedForBuffering: boolean;
}

export interface RoomUploadProgress {
  fileId: string;
  fileName: string;
  percent: number;
  status: 'uploading' | 'retrying' | 'error' | 'completed';
  uploaderName?: string;
}

export interface P2PRelayIncomingPayload {
  transferId: string;
  fromUserId: string;
  fromNickname: string;
  fileName: string;
  size: number;
  mimeType: string;
  relayUrl: string;
}

export interface TrafficCategoryStats {
  inBytes: number;
  outBytes: number;
  requests: number;
}

export interface ServerTrafficStats {
  startedAt: number;
  uptimeSeconds: number;
  totalInBytes: number;
  totalOutBytes: number;
  currentInBps: number;
  currentOutBps: number;
  peakInBps: number;
  peakOutBps: number;
  categories: {
    videoUpload: TrafficCategoryStats;
    videoStream: TrafficCategoryStats;
    chatMedia: TrafficCategoryStats;
    p2pRelay: TrafficCategoryStats;
    socketIo: TrafficCategoryStats;
    apiAndStatic: TrafficCategoryStats;
  };
  resources: {
    activeVideoRooms: number;
    activeChatRooms: number;
    activeP2PRooms: number;
    onlineUsers: number;
    activeStreams: number;
    activeUploads: number;
    memoryRssMb: number;
    heapUsedMb: number;
    storage: {
      videoRoomsBytes: number;
      chatMediaBytes: number;
      globalChatMediaBytes: number;
      p2pRelayBytes: number;
      totalBytes: number;
    };
  };
}

export interface ReadyCheckState {
  id: string;
  startedBy: string;
  startedAt: number;
  readyUserIds: string[];
}

export interface PinnedChatMessage {
  id: string;
  nickname: string;
  text: string;
  pinnedBy: string;
  pinnedAt: number;
  hasMedia?: boolean;
  mediaKind?: 'image' | 'video' | 'audio';
  isSticker?: boolean;
}

export interface RoomState {
  roomId: string;
  hostId: string;
  users: Record<string, User>;
  playlist: PlaylistItem[];
  currentTrackIndex: number;
  playbackState: RoomPlaybackState;
  activeUpload?: RoomUploadProgress | null;
  readyCheck?: ReadyCheckState | null;
  pinnedMessage?: PinnedChatMessage | null;
  cinema3dRoom?: Cinema3DRoomSession | null;
  emptyTimeoutId?: NodeJS.Timeout | null;
}

export interface ChatMediaAttachment {
  id: string;
  url: string;
  filename: string;
  originalName: string;
  mimeType: string;
  size: number;
  mediaKind: 'image' | 'video' | 'audio';
  expired?: boolean;
}

export interface ChatReplyRef {
  id: string;
  userId: string;
  nickname: string;
  text: string;
  hasMedia?: boolean;
  mediaKind?: 'image' | 'video' | 'audio';
  isSticker?: boolean;
}

export interface Cinema3DInvitePayload {
  roomType: Cinema3DRoomType;
  roomName: string;
  roomEmoji: string;
  theme: Cinema3DTheme;
  maxSeats: number;
  createdByNickname: string;
}

export interface ChatMessage {
  id: string;
  userId: string;
  nickname: string;
  prefix?: string;
  text: string;
  timestamp: number;
  editedAt?: number;
  type: 'message' | 'system' | 'action';
  media?: ChatMediaAttachment;
  stickerId?: string;
  stickerUrl?: string;
  replyTo?: ChatReplyRef;
  cinema3dInvite?: Cinema3DInvitePayload;
}

export interface DanmakuItem extends ChatMessage {
  topPercent: number; // For floating danmaku position
}

export interface FloatingEmojiItem {
  id: string;
  emoji: string;
  nickname: string;
  xPercent: number;
}

export interface VoiceSignalPayload {
  type: 'offer' | 'answer' | 'ice-candidate';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface ClientToServerEvents {
  'app:register': (payload: {
    nickname: string;
    networkMode: NetworkConnectionMode;
    activeTab: AppRoomTab;
  }) => void;
  'app:update_state': (payload: {
    nickname?: string;
    networkMode?: NetworkConnectionMode;
    activeTab?: AppRoomTab;
  }) => void;
  'global_chat:send': (payload: { text: string; replyTo?: ChatReplyRef; stickerId?: string }) => void;
  'global_chat:delete': (payload: { messageId: string }) => void;
  'global_p2p:offer': (payload: GlobalP2POfferPayload & { targetUserIds: string[] }) => void;
  'global_p2p:decision': (payload: GlobalP2PDecisionPayload & { targetUserId: string }) => void;
  'global_p2p:signal': (payload: P2PSignalPayload & { targetUserId: string; transferId: string }) => void;
  'chat_room:create': () => void;
  'chat_room:join': (payload: { code: string }) => void;
  'chat_room:join_lan': () => void;
  'chat_room:leave': () => void;
  'p2p_room:create': () => void;
  'p2p_room:join': (payload: { code: string }) => void;
  'p2p_room:join_lan': () => void;
  'p2p_room:leave': () => void;
  'yt_room:create': () => void;
  'yt_room:join': (payload: { code: string }) => void;
  'yt_room:leave': () => void;
  'yt_room:add_track': (payload: {
    videoId: string;
    provider?: BetaVideoProvider;
    title?: string;
    author?: string;
    thumbnailUrl?: string;
    playNow?: boolean;
  }) => void;
  'yt_room:change_track': (payload: { trackIndex: number }) => void;
  'yt_room:delete_track': (payload: { trackId: string }) => void;
  'yt_room:play': (payload: { currentTime: number }) => void;
  'yt_room:pause': (payload: { currentTime: number }) => void;
  'yt_room:seek': (payload: { targetTime: number }) => void;
  'yt_room:ad_state': (payload: { active: boolean; currentTime?: number }) => void;
  'yt_room:chat_send': (payload: { text: string; replyTo?: ChatReplyRef; stickerId?: string }) => void;
  'yt_room:chat_delete': (payload: { messageId: string }) => void;
  'room:join': (payload: { roomId: string; nickname: string; hostToken?: string }) => void;
  'room:join_lan': (payload: { nickname: string; hostToken?: string }) => void;
  'room:leave': () => void;
  'user:change_nickname': (payload: { nickname: string }) => void;
  'user:set_prefix': (payload: { targetUserId: string; prefix: string }) => void;
  'sync:time_ping': (payload: { clientSentAt: number }) => void;
  'host:play': (payload: { currentTime: number }) => void;
  'host:pause': (payload: { currentTime: number }) => void;
  'host:seek': (payload: { targetTime: number }) => void;
  'host:force_play': () => void;
  'host:change_track': (payload: { trackIndex: number }) => void;
  'host:add_local_tracks': (payload: { tracks: LocalTrackInput[]; mode?: 'local' | 'p2p' }) => void;
  'host:reorder_playlist': (payload: { newOrderIds: string[] }) => void;
  'host:delete_track': (payload: { fileId: string }) => void;
  'host:transfer_host': (payload: { newHostUserId: string }) => void;
  'host:start_ready_check': () => void;
  'host:cancel_ready_check': () => void;
  'client:ready_confirm': () => void;
  'host:pin_message': (payload: {
    messageId: string;
    text?: string;
    nickname?: string;
    hasMedia?: boolean;
    mediaKind?: 'image' | 'video' | 'audio';
    isSticker?: boolean;
  }) => void;
  'host:unpin_message': () => void;
  'client:buffering_start': () => void;
  'client:buffering_end': () => void;
  'client:progress': (payload: { currentTime: number }) => void;
  'client:local_ready_state': (payload: { readyTrackIds: string[]; mismatchTrackIds?: string[] }) => void;
  'client:p2p_seed_state': (payload: { seedTrackIds: string[] }) => void;
  'p2p:signal': (payload: P2PSignalPayload & { targetUserId: string }) => void;
  'draw:points': (payload: { strokeId: string; color: string; points: DrawPointInput[] }) => void;
  'host:close_room': () => void;
  'chat:send': (payload: { text: string; replyTo?: ChatReplyRef; stickerId?: string }) => void;
  'chat:edit': (payload: { messageId: string; text: string }) => void;
  'chat:delete': (payload: { messageId: string }) => void;
  'chat:typing': (payload: { isTyping: boolean }) => void;
  'chat:floating_emoji': (payload: { emoji: string }) => void;
  'upload:progress': (payload: {
    fileId: string;
    fileName: string;
    percent: number;
    status: 'uploading' | 'retrying' | 'error' | 'completed';
  }) => void;
  'upload:clear': (payload: { fileId: string }) => void;
  'voice:state': (payload: { mode: VoiceMode; isMicOn: boolean; isSpeaking: boolean }) => void;
  'voice:signal': (payload: VoiceSignalPayload & { targetUserId: string }) => void;
  'cinema3d:create_room': (payload: { roomType: Cinema3DRoomType; theme?: Cinema3DTheme }) => void;
  'cinema3d:close_room': () => void;
  'cinema3d:set_theme': (payload: { theme: Cinema3DTheme }) => void;
  'cinema3d:join': (payload?: { avatar?: Cinema3DAvatarConfig }) => void;
  'cinema3d:leave': () => void;
  'cinema3d:select_seat': (payload: { seatIndex: number }) => void;
  'cinema3d:set_pose': (payload: { pose: Cinema3DPoseId }) => void;
  'cinema3d:update_avatar': (payload: { avatar: Cinema3DAvatarConfig }) => void;
  'cinema3d:head_look': (payload: { yaw: number; pitch: number }) => void;
  'cinema3d:action': (payload: { action: Cinema3DActionId; targetUserId?: string }) => void;
}

export interface ServerToClientEvents {
  'app:init': (payload: {
    users: AppUserPresence[];
    selfLanGroupHash: string;
    globalChatHistory: ChatMessage[];
  }) => void;
  'app:users_updated': (payload: { users: AppUserPresence[] }) => void;
  'app:version': (manifest: {
    version: string;
    versionCode: number;
    minSupportedVersion: string;
    channel: string;
    notes: string;
    updatedAt: string;
    webBundleUrl?: string;
    webBundleSha256?: string;
    apkVersionCode?: number;
    apkUrl?: string;
    apkSha256?: string;
    source?: 'local' | 'github' | 'manifest';
  }) => void;
  'chat_room:joined': (payload: {
    roomKey: string;
    code: string | null;
    isLan: boolean;
    history: ChatMessage[];
    users: AppUserPresence[];
  }) => void;
  'chat_room:left': () => void;
  'chat_room:users_updated': (payload: { users: AppUserPresence[] }) => void;
  'p2p_room:joined': (payload: {
    roomKey: string;
    code: string | null;
    isLan: boolean;
    users: AppUserPresence[];
  }) => void;
  'p2p_room:left': () => void;
  'p2p_room:users_updated': (payload: { users: AppUserPresence[] }) => void;
  'yt_room:joined': (payload: { state: YouTubeRoomState }) => void;
  'yt_room:left': () => void;
  'yt_room:users_updated': (payload: { users: AppUserPresence[] }) => void;
  'yt_room:playlist_updated': (payload: { playlist: YouTubeTrack[]; currentTrackIndex: number }) => void;
  'yt_room:sync_play': (payload: { currentTime: number; serverTimestamp: number }) => void;
  'yt_room:sync_pause': (payload: { currentTime: number }) => void;
  'yt_room:sync_seek': (payload: { targetTime: number; serverTimestamp: number }) => void;
  'yt_room:ad_wait_updated': (payload: { waitingUsers: AdWaitUser[] }) => void;
  'yt_room:chat_message': (message: ChatMessage) => void;
  'yt_room:chat_deleted': (payload: { messageId: string }) => void;
  'global_chat:message': (message: ChatMessage) => void;
  'global_chat:deleted': (payload: { messageId: string }) => void;
  'global_chat:media_pruned': (payload: { deletedMediaIds: string[] }) => void;
  'global_p2p:offer': (payload: GlobalP2PIncomingOffer) => void;
  'global_p2p:decision': (payload: GlobalP2PDecisionPayload & { fromUserId: string }) => void;
  'global_p2p:signal': (payload: P2PSignalPayload & { fromUserId: string; transferId: string }) => void;
  'p2p_relay:incoming': (payload: P2PRelayIncomingPayload) => void;
  'room:init_state': (state: RoomState) => void;
  'room:user_joined': (user: User) => void;
  'room:user_left': (payload: { userId: string; newHostId?: string }) => void;
  'room:user_updated': (payload: { userId: string; nickname: string }) => void;
  'room:user_prefix_updated': (payload: { userId: string; prefix: string }) => void;
  'room:user_local_state': (payload: {
    userId: string;
    readyTrackIds: string[];
    mismatchTrackIds: string[];
  }) => void;
  'room:user_p2p_state': (payload: { userId: string; seedTrackIds: string[] }) => void;
  'p2p:signal': (payload: P2PSignalPayload & { fromUserId: string }) => void;
  'draw:points': (payload: DrawStrokePacket) => void;
  'room:host_changed': (payload: { hostId: string }) => void;
  'sync:time_pong': (payload: { clientSentAt: number; serverTime: number }) => void;
  'sync:play': (payload: { currentTime: number; serverTimestamp: number }) => void;
  'sync:pause': (payload: { currentTime: number }) => void;
  'sync:seek': (payload: { targetTime: number }) => void;
  'sync:buffering_wait': (payload: { waitingForUsers: string[] }) => void;
  'sync:buffering_resolved': () => void;
  'playlist:updated': (payload: { playlist: PlaylistItem[]; currentTrackIndex: number }) => void;
  'users:progress': (payload: { userId: string; currentTime: number }) => void;
  'chat:message': (message: ChatMessage) => void;
  'chat:edited': (payload: { messageId: string; text: string; editedAt: number }) => void;
  'chat:deleted': (payload: { messageId: string }) => void;
  'chat:typing': (payload: { userId: string; nickname: string; isTyping: boolean }) => void;
  'chat:floating_emoji': (item: FloatingEmojiItem) => void;
  'chat:media_pruned': (payload: { deletedMediaIds: string[] }) => void;
  'chat:pinned_updated': (pinned: PinnedChatMessage | null) => void;
  'room:ready_check_updated': (readyCheck: ReadyCheckState | null) => void;
  'upload:progress': (progress: RoomUploadProgress | null) => void;
  'voice:user_state': (payload: {
    userId: string;
    mode: VoiceMode;
    isMicOn: boolean;
    isSpeaking: boolean;
  }) => void;
  'voice:signal': (payload: VoiceSignalPayload & { fromUserId: string }) => void;
  'room:closed': (payload: { reason: string }) => void;
  'error:notification': (payload: { message: string }) => void;
  'cinema3d:room_updated': (payload: {
    room: Cinema3DRoomSession | null;
    participants: Record<string, Cinema3DParticipant>;
  }) => void;
  'cinema3d:state': (payload: {
    room: Cinema3DRoomSession | null;
    participants: Record<string, Cinema3DParticipant>;
  }) => void;
  'cinema3d:room_full': (payload: { roomType: Cinema3DRoomType; maxSeats: number }) => void;
  'cinema3d:participant_updated': (payload: { userId: string; participant: Cinema3DParticipant }) => void;
  'cinema3d:participant_left': (payload: { userId: string }) => void;
  'cinema3d:head_look': (payload: { userId: string; yaw: number; pitch: number }) => void;
  'cinema3d:action_event': (event: Cinema3DActionEvent) => void;
}

