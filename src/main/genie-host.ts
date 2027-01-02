import './process-start.js';
import './close-inherited-fds.js';
// ^ FIRST but for process-start, which opens nothing: close inherited handles before a contributor opens its own.
import { BUILT_IN_MCP_SERVERS } from '../core/agent-mcp.js';
import { appMcpServersFor, type AppMcpChange, type AppMcpView } from '../core/app-mcp.js';
import { lookForAppMcp } from './app-mcp-look.js';
import { SecurityNoticeBook } from '../core/security-notices.js';
import { SecurityAlertsHost } from './security-alerts-host.js';
import { awakeProjects } from './awake-projects.js';
import { featureDownload } from './feature-download.js';
import { HostFeatures } from './features-host.js';
import { personMailPort, settingsMailKeep } from './feature-mail.js';
import { pictureFetch } from './mail-pictures.js';
import { launcherToolchain } from './launcher-toolchain.js';
import { FeatureCallers } from './feature-callers.js';
import { NOT_DURING_UPDATE_TOLD, WorkLanes } from './work-lanes.js';
import { PACKAGES } from './toolchain-lanes.js';
import { nativeFeatureToolchain, adoptFeatureEnvironment, restoreHostEnvironment } from './feature-native-toolchain.js';
import { applyStartupUpdates, START_PROVIDERS } from './startup-updates-host.js';
import { CliReadings, FOLDER_WAIT_MS, MESSAGE_WAIT_MS, READING_END_MS } from '../core/cli-readings.js';
import { ProviderHold, spacedAfterHold } from '../core/provider-hold.js';
import { RestoreStates, backWords, keptState, siteStateBack, type RestoreState } from '../core/restore-states.js';
import { startProgress } from '../core/start-progress.js';
import { PROVIDER_TOOL } from '../core/cli-repair.js';
import { featureWorkspaceFiles } from './feature-workspace-files.js';
import { configAgain, syncWorkspaceFiles } from './host-workspace-files.js';
import { AgentFilesHealth } from '../core/agent-files-health.js';
import { alertAgents } from '../core/alert-diff.js';
import { filesTrust, trustWithoutHosting } from './agent-files-trust.js';
import { GENIE_MCP, heldForMcp, holdForMcp } from './mcp-listening.js';
import { IssueWatchReplica } from './issue-watch-replica.js';
import { hostIssueWatchTools, sayIssueWatchSounds } from './issue-watch-tools.js';
import { seenWith, whatsNewFor, whatsNewOfParts } from '../core/whats-new.js';
import { PART_NOTES, RELEASE_NOTES } from './release-notes.js';
import { signedOutGithubView } from '../core/github.js';
import type { MachineFeaturePorts } from './feature-machine.js';
import { getTailscaleStatus, installTailscale, readAuthenticode, tailscaleCommand, tailscaleUp } from './tailscale-cli.js';
import { tailscaleLive } from './tailscale-live.js';
import { ensureFirewallRule, firewallReader, readFirewallRule, removeFirewallRule } from './remote-firewall.js';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect, createServer, type Server } from 'node:net';
import { hostname, uptime } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE_PROTOCOL, hostEndpoint, parseHostRecord, type HostRecord } from '../core/engine-protocol.js';
import { stopProgress, stopProgressFile, type StopProgress } from '../core/stop-progress.js';
import { hostActivityOf } from '../core/host-activity.js';
import { needsYouCount } from '../core/deck.js';
import { renameOverSync } from '../core/atomic-rename.js';
import { lineTransport } from '../core/line-transport.js';
import { describeProcesses, systemProcessTree } from '../core/process-tree.js';
import { makeServiceExec } from './service-exec.js';
import { doctorHoldNow } from './genie-running-file.js';
import { genieRunningFile } from '../core/genie-running.js';
import { noteEndedWrites, type WriterRecord } from './ended-writes.js';
import { openLifecycleLog } from './lifecycle-log.js';
import { stopToStartAgain, trustRestart as trustRestartOf } from './trust-restart.js';
import { chatHomesOf, sessionAccountsOf } from './session-accounts.js';
import { genieRoot, legacyProviderHomes, osaHomeDir, runtimeDir, sessionsDir, userHome } from './paths.js';
import { attachDataRoot, machineMarkOf } from './data-root.js';
import { AttachHost } from './attach-host.js';
import { WorkspaceStorage, type ChatFile } from './workspace-storage-host.js';
import { storageFeaturePort } from './storage-feature-port.js';
import type { InUseFolder } from '../core/workspace-storage.js';
import { threadAttachmentFiles } from '../core/thread-store.js';
import { AccountsHost } from './accounts-host.js';
import { SettingsFollow } from './account-settings-follow-host.js';
import { ACP_PROVIDERS, isAcpProvider, type AcpProvider } from '../core/engine.js';
import { prepareGenieSupervisor, removeStaleSupervisorBuilds, supervisorImagesRunning } from './prism-supervisor.js';
import { SessionEngineServer } from './session-engine-server.js';
import { readTynnPage } from './tynn-page-client.js';
import type { TynnBoardPorts } from './tynn-board-client.js';
import { StallWatchdog } from './stall-watchdog.js';
import { watchHolds } from './hold-stack.js';
import { HangWatchdog } from './hang-watchdog.js';
import { CrashStateHost } from './crash-state-host.js';
import { EXIT_NO_ROOM } from '../core/no-room.js';
import { noRoomFor } from './disk-room.js';
import { crashHeader, exitRecordOf, previousRunCause, previousRunRecord, readLifecycleTail, writeCrashRecord } from './crash-records.js';
import { runningAgentNote } from '../core/crash-record.js';
import { pluginGuardOption } from './plugin-guard-memory.js';
import { accountLaunchDir, claudeLaunchConfigDir, providerBinary, realProgramPorts, realClaudeCliOptions, realCodexCliOptions, realDescribeClaude, realListModels, SessionHost, takeOverPlugin } from './session-host.js';
import { accountsToOffer, ClaudeAccountsLive, claudeSignedInNow, CodexAccountsLive, usageReadRefusal, WhoSignedIn } from './claude-accounts-live.js';
import { RefusedSignIns } from '../core/refused-sign-ins.js';
import { switchNotes } from '../core/cloud-accounts.js';
import { cloudProgramsRoot, whoPaysProblem, whoPaysProblems } from './cloud-launch.js';
import { CloudPrograms, installThroughToolchain, withCloudPrograms } from './cloud-programs.js';
import { cloudProgramStarter, cloudSignedIn, signInToCloud } from './cloud-sign-in.js';
import { CloudTests, testCloudAccount } from './cloud-test.js';
import { unzip } from './unzip.js';
import { claudeAccountNamed, claudeSignedInActive, ClaudeSignIns, CODEX_SIGN_IN, inItsFolder, realClaudeLogin, type ClaudeSignInPorts } from './claude-sign-ins.js';
import { accountStartRefusal, removeCodexAccountDir } from './codex-account-dirs.js';
import { describeCodexAccount, readCodexUsage, signInCodexAccount, signOutCodexAccount } from './codex-accounts.js';
import { removeAccountDir, signInFolderRefusal } from './claude-account-dirs.js';
import { AgentChats } from './agent-chats.js';
import { CHAT_DATE_LOOK_MS, ChatDates, claudeRetentionFiles } from './chat-dates.js';
import { KeptFiles } from './kept-files.js';
import { claudeProcesses, diskDeckItem } from '../core/kept-files.js';
import { HostRegistryStore } from './agent-stores-replica.js';
import { ProviderModelCache } from '../core/provider-models.js';
import { HeadroomFeed, headroomBufferMs } from '../core/headroom-board.js';
import { UsageProbes } from '../core/usage-probe.js';
import { readClaudeUsageLogged } from './claude-usage-read.js';
import type { Headroom, ReadingStamp } from '../core/headroom.js';
import { ReadingAttribution } from '../core/reading-attribution.js';
import { LIMIT_ALERTS_SETTING, LimitAlertService, LimitNoticeBook, parseLimitAlerts } from '../core/limit-alerts.js';
import { StalledTurnBook } from '../core/hung-call.js';
import { mailClosedDeckItem } from '../core/mail-closed.js';
import { mailLostDeckItem } from '../core/mail-lost.js';
import { devicesLostDeckItem, devicesUnreadDeckItem } from '../core/paired-devices-notice.js';
import { MAIL_COPY_SYSTEM_STOP } from './mail-copy.js';
import { notSavedDeckItem } from '../core/not-saved.js';
import { AccountStaysNotices, type FailedMove } from '../core/account-stays.js';
import { SWITCH_OFFER_WINDOWS_SETTING, SwitchOfferService } from '../core/switch-offer.js';
import { saveNote, saveNoteChoice, SAVE_NOTE_SETTING } from '../core/save-note.js';
import { accountRoom, activeOutView, ActiveOutService, ACTIVE_OUT_SETTING, SWITCHED_SAID_MS, asNotice, type AccountRoom, type ActiveOutView } from '../core/active-out.js';
import { SwitchBackService } from '../core/switch-back.js';
import { accountsView, type AccountsSnapshot } from '../core/accounts-view.js';
import { pressOf, type AccountsAction, type AccountsActResult } from '../core/account-settings.js';
import { WorkBook } from '../core/at-work.js';
import type { AccountKeyRequest, KeepKeyResult } from '../core/account-key.js';
import { openedYours, openYours, pressOfFeature } from '../core/feature-press.js';
import { accountPayment, usageReadCosts } from '../core/account-payment.js';
import { paysThrough, withoutSignIn } from '../core/accounts.js';
import { AccountKeys } from './account-keys.js';
import { TrustVerdicts } from './trust-verdict.js';
import { setGitReadPolicy, trustAwarePolicy } from './git-read-policy.js';
import { writeGenieInstructions } from './genie-instructions.js';
import { SpawnLedger } from './spawn-ledger.js';
import { startSpawnRelay, type SpawnRelay } from './spawn-relay.js';
import { ComputerLoadHost, loadReaderHere, ptyOwnersOf, TerminalOpeners, toldAside } from './computer-load-host.js';
import { routeExecThroughSpawnHost, SpawnHostClient } from './spawn-host-client.js';
import { setGitExecRoute } from './git-exec.js';
import { ProcessSupervisor, osPidAlive } from './process-supervisor.js';
import { endChildTrees } from './end-child-trees.js';
import { LinkGate } from './linked-stream.js';
import { composeHosting, type HostingStack } from './hosting-compose.js';
import { readySiteForYourBrowser } from './site-reach-open.js';
import { WindowElevation } from './hosting-host.js';
import type { ElevationOutcome, PrivilegedStep } from './elevate.js';
import type { RemoteHost } from './remote-host.js';
import { AppInboxHost } from './app-inbox-host.js';
import { shutDownHosted } from './host-shutdown.js';
import { startBeat } from './safe-mode-beat.js';
import { comeBackAfterSuddenEnd, lifeOf } from './sudden-end.js';
import { SafeMode } from './safe-mode-host.js';
import { SessionRecord } from './session-record.js';
import { hostHostingOptions, hostMachinePaths, phpCacheInputs } from './hosting-inputs.js';
import { TerminalHost } from './terminal-host.js';
import { TerminalsService } from './terminals-host.js';
import { terminalWorkspaceOf, workspaceFolders } from './host-share-scope.js';
import { TakeOverHost, takeOverSignInWords } from './take-over-host.js';
import { followWorkspaceColors, WorkspaceColors } from './workspace-color-host.js';
import { AgentSettingsMoves } from './agent-config-host.js';
import { changeProjectJson } from './project-json.js';
import { nodeEnvelopeFs } from './envelope-sites-host.js';
import { CloneOffersService } from './clone-offers-service.js';
import { nodeSaveGit, workspaceSaveOps } from './workspace-save-host.js';
import { elementSourcesFor } from './workspace-save-sources.js';
import { cloneRestorePorts, nodeCloneFiles } from './workspace-clone-ports.js';
import { restoreClone, watchNewWorkspaces, type CloneRestorePorts } from './workspace-clone-restore-host.js';
import { ComesBack } from './comes-back.js';
import { CloneWatch } from './clone-watch-host.js';
import { withElements } from '../core/workspace-elements.js';
import { scheduleScratchSweep, scratchArea } from './scratch-area.js';
import { clearTakeOverLeftovers, takeOverFilesGone, takeOverLaunch } from './take-over-launch.js';
import { codexConfigFiles, codexManagedFile } from './codex-server-names.js';
import { TakeOverService } from './take-over-service.js';
import { openCallersTerminalWindow, type TerminalWindowPorts } from './host-terminal-windows.js';
import { hostMcpRecovery, withMcpRecovery } from './host-mcp-recovery.js';
import { toolsBackWords } from '../core/mcp-wait.js';
import { ServerWaits } from './mcp-server-waits.js';
import { crashReportHost } from './crash-report-host.js';
import { hostSignIns } from './host-sign-ins.js';
import { takeOverRouteOf } from '../core/take-over-route.js';
import { ProcessBook } from './process-book.js';
import { KeptProcessLogs } from './kept-process-logs.js';
import { nudgeOnRoster } from './scheduled-nudge.js';
import { BrowserService } from './browser-service.js';
import { spawnBrowserProcess, spawnGenieWindow, spawnUpdaterProcess, windowExitOf } from './engine-launch.js';
import { helperLaunch, hostDrainAgents, hostInstallDir, hostRunsFromCopy, relaunchSpec, remoteUpdatesPort, updaterDefaultLaunch, updaterHelperEnv, UpdatesService, writeUpdateFailed } from './updates-host.js';
import { updateFailedFile } from './update-failed-file.js';
import { launcherClientFailedFile, launcherFailedFile } from './launcher-failed-file.js';
import { latestFailed, withWhatCameBack } from '../core/update-failed.js';
import { shareLinksOver } from './tynn-share-links.js';
import { AgentShutdownDrain } from '../core/agent-shutdown-drain.js';
import { drainedCliUpdate, resumeAfterCliUpdate } from '../core/cli-update-drain.js';
import { MovesOver } from '../core/moves-over.js';
import { cutMoveItem, moveToldItem, resumeAfterMove, resumeAfterMoveRolledBack } from '../core/workspace-move.js';
import { WorkspaceMoves, nodeMoveDisk } from './workspace-move-host.js';
import { MoveRecords } from './workspace-move-records.js';
import { claudeConfigPlace, repairClaudeConfig } from './claude-config-repair.js';
import { CodexConfigOff, type CodexPlace } from './codex-config-off.js';
import { carryClaudeSessions, carryClaudeTrust, claudeConfigFiles, claudeStores, fixGitPaths, relinkInside, type Undo } from './workspace-move-fixups.js';
import { holdTerminals, reopenHeldTerminals, type MoveTerminalPorts } from './workspace-move-terminals.js';
import type { FeaturePorts } from './feature-ipc.js';
import { killProcessAsync, listProcessesAsync, tcpSocketsOwnedByAsync } from './process-list.js';
import { windowReleased } from './window-release.js';
import { channelFrom } from '../core/update-channel.js';
import type { ReleaseLike } from '../core/update-notes.js';
import { hostIdleMs, hostIdleStep } from '../core/host-idle.js';
import { NO_BROWSER_HERE, NO_UPDATES_HERE, hostCapabilities } from '../core/host-runtime.js';
import { fts5Refusal } from './fts5-check.js';
import { restrictHostPipe } from './host-pipe-acl.js';
import { onTheClock } from '../core/tray-only.js';
import { hostSummaryFeed, hostSummaryOf } from '../core/host-summary.js';
import { remoteWatchFeed, remoteWatchOf } from '../core/remote-watch.js';
import { settingsWatchFeed } from './settings-watch.js';
import { hostRegistryAnswers, registryWatchFeed } from './registry-protocol.js';
import { followToolSetting } from './tool-setting.js';
import { frontDoorViewOf, frontDoorWatchFeed } from '../core/front-door-watch.js';
import { mailSignalsOfRead, mailSignalsOfSend } from '../core/mail-actions.js';
import { startFlowsOnOutsideMail } from './outside-mail-flows.js';
import { sayThings } from '../core/thing-sounds.js';
import { hostDraftPrune } from './host-draft-prune.js';
import { accountKeyOf } from '../core/remote-window-policy.js';
import { MachineLock } from './machine-lock.js';
import { ProcessScheduler } from './process-scheduler.js';
import { ProcessBookReplica, ProcessesService } from './processes-host.js';
import { FlowStore } from './flow-store.js';
import { FlowsReplica, FlowsService } from './flows-host.js';
import { FLOW_UNTRUSTED_REASON } from './flow-scheduler.js';
import { startFlowsEngine } from './flows-engine.js';
import { FlowCallers, createFlowToolCaller } from './flow-tools.js';
import { GAppBridge, GAppCallers, createGAppToolRunner } from './gapp-bridge.js';
import { askOnDeck, gappSessions, gappsApi } from './gapps-api.js';
import { GAppPreviews } from './gapp-previews.js';
import { runV1FlowImport } from './v1-flows.js';
import { moveScheduledTasksOutOfFlows } from './scheduled-tasks-move.js';
import { startForWork } from './start-on-demand.js';
import { StoppedByPerson } from './stopped-by-person.js';
import { missingFolderRefusal, startRefusal } from './workspace-ops-host.js';
import { agentCapFrom, HUMAN, inboxAgentPaused, inboxSessionOf } from '../core/inbox.js';
import { afterStopOf } from '../core/provider-stops.js';
import { limitOf } from '../core/shell-limits.js';
import { resolveAddress as resolveOnRoster } from '../core/inbox.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import { createThroughAddAgent } from './mcp-tools-agents.js';
import { CouncilNotices, councilMailer, startCouncilNotices } from './council-notices.js';
import { madeHere, readKeptFile, startTynnApprovals, TynnApprovals } from './tynn-approvals.js';
import { COUNCIL_DECK_PREFIX } from '../core/council-deck.js';
import { TYNN_APPROVAL_DECK_PREFIX } from '../core/tynn-approvals.js';
import { tynnApprovedAgent } from './tynn-approved-agent.js';
import { pidAlive } from './engine-launch.js';
import { hostBrowserStart } from './host-browser-start.js';
import { callLauncher, launcherReachable, launcherWire } from './launcher-control.js';
import { InstalledParts } from './installed-parts.js';
import { calledOffFile, launcherHostUpdate, launcherUpdaterPort } from './launcher-updates.js';
import { launcherEnvFrom, launcherLink } from '../core/launcher-link.js';
import { launcherProgram } from './launcher-place.js';
import { restoresAtBoot } from './boot-restore-owner.js';
import { HeldWakes, MAKE_UP_WAIT_MS, UpdateHold } from './update-hold.js';
import { restoreAfterRelaunch } from './relaunch-restore.js';
import { RESTORE_GAP_MS, RESUME_AFTER_CALLED_OFF, RESUME_AFTER_RESTART, RESUME_AFTER_SUDDEN_END } from '../core/upgrade-drain.js';
import { cannotRunWords, providerName } from '../core/provider-health.js';
import { FilesWatchHub } from './files-watch-hub.js';
import { workerWatchSource } from './files-watch-worker.js';
import { openHostKeychain, type HostKeychain } from './host-keychain.js';
import { deployFetch } from './deploy-fetch.js';
import { atTestClouds, pageAtTestClouds } from './deploy-test-clouds.js';
import { DEPLOYS } from '../core/deploy-on.js';
import { deployAdapters } from './deploy-adapters.js';
import { deployHost } from './deploy-host.js';
import { hostLegacyAdopt } from './host-legacy-adopt.js';
import { fileMigrationBook, hostVault } from './keychain-migration.js';
import { podApproval, startProofOfDone } from './proof-of-done-host.js';
import { GithubAccount } from './github-account.js';
import { GithubAccountService } from './github-account-service.js';
import { HostContacts } from './host-contacts.js';
import { startAssignedWorkspaces } from './assigned-workspaces-host.js';
import { hostHttpsFetch } from './host-https-fetch.js';
import { relayFetchOver } from './host-relay-fetch.js';
import { agentSyncFile } from './agent-sync-file.js';
import { AwsProfiles, awsProfileNote } from './aws-profile.js';
import { agentArchive } from './agent-archive.js';
import { widerDeckItem } from '../core/agent-arrivals.js';
import { agentFiles } from './agent-files.js';
import { recordBeforeStop, recordOrRefuse, recordShutdown, type AtQuitLists } from './shutdown-record.js';
import { agentStart, orAboutToStart, placesTaken, takenOverFirst, type AgentStart, type AgentStarts } from './agent-start.js';
import { startWait } from './start-wait.js';
import type { SyncAnswer, SyncedHere } from '../core/agent-sync-state.js';
import { agentSyncQueue, type AgentSyncQueue } from './agent-sync-queue.js';
import { putBackFromTrash } from './agent-trash.js';
import { hostAgentKeys } from './host-agent-keys.js';
import { chmod, mkdir, readFile as readFileText, stat as statFile } from 'node:fs/promises';
import { attachWebSocketServer } from '@particle-academy/fancy-ws';
import { LOCAL_EVENTS, transportHub, type CallContext, type RemoteMethod } from '../core/remote-protocol.js';
import { CAP_ELEVATION_PROMPT, CAP_IDENTITY_PROMPT, ELEVATION_EVENT, type ElevatedBatch, type Elevate } from '../core/elevation.js';
import { ElevationBroker } from './elevation-broker.js';
import { privilegedBatch, privilegedOutcome, realSudoPath, realSudoSpawn, runElevatedWithPassword, serialized, type AskPassword } from './linux-elevation.js';
import { deviceLinkProtocol } from './device-link-protocol.js';
import { REMOTE_PORT } from '../core/tailscale.js';
import { remoteListener } from './remote-listen.js';
import { remoteAccess } from './remote-access.js';
import { staticServer } from './static-page.js';
import { cloudNeverLocks, hostRemoteApi, RemoteAccessHost, RemoteAccessService } from './remote-access-host.js';
import { accountsOwnAnswers, type AccountsPort } from './accounts-protocol.js';
import { ActivityLogStore, ActivityRecorder, activityLogOwnAnswers, activityLogPortOf } from './activity-log-host.js';
import { ComplianceAsking } from './compliance-asking.js';
import { ComplianceFiles } from './compliance-files.js';
import { ComplianceHeld } from './compliance-held.js';
import { HeldMail, toInbox } from './compliance-mail.js';
import { reviewerOf } from '../core/compliance/review-rules.js';
import { ComplianceHost } from './compliance-host.js';
import { ComplianceRuns } from './compliance-runs.js';
import { repoPlaces } from './repo-places.js';
import { reviewSessionFor, ReviewSessions } from './review-session.js';
import { complianceOwnAnswers } from './compliance-protocol.js';
import { listenForAnswer } from './deploy-loopback.js';
import { DeployPageHost } from './deploy-page-host.js';
import { DeployWatch } from './deploy-watch.js';
import { deployOwnAnswers } from './deploy-protocol.js';
import { workspaceRepos } from './workspace-repos.js';
import { cueAgentOf, type CueAgent } from '../core/sound-cues.js';
import { uploadSender } from './uploads.js';
import { sacredNameOf } from '../core/agent-adoption.js';
import { RelayHostService } from './relay-host-service.js';
import { readOwnWorkstation } from './own-workstation-reader.js';
import { heldCount } from './held-count.js';
import { dialFrontDoor, type HostSites } from './relay-site.js';
import { withDirectSites } from './direct-sites.js';
import type { AskedHostApi } from './remote-host.js';
import { hostAloneApi } from './host-alone-api.js';
import { APP_WINDOW, hostLocalPorts } from './host-local-ports.js';
import { ProtocolTunnels } from './protocol-tunnels.js';
import { HOST_LOCAL_OWNER, hostFilesWatch, hostTynnWatch } from './host-local-watches.js';
import { hostOwnerOps } from './host-owner-ops.js';
import { LocalStagingArea } from './local-staging-area.js';
import { withComms } from './dashboard-comms.js';
import { Registry } from './registry.js';
import { FilesHost } from './files-host.js';
import { fileEventsOf } from '../core/files-panel.js';
import { gitFileStatus, gitRun, gitShowHead } from './git-ports.js';
import { askerLiveFrom } from './asker-live.js';
import { startFaultLine } from '../core/start-failure-line.js';
import { agentRunLine } from '../core/start-why.js';
import { assembleDeckItems } from './deck-assembly.js';
import { Coalescer, realSchedule } from '../core/coalesce.js';
import { AGENT_PUSH_INTERVAL_MS } from './agent-push.js';
import { isOsAgent } from '../core/os-agent.js';
import { machineKeyOf, readMachineId } from './machine-key.js';
import { execFileRunner, execFileText } from './toolchain-runner.js';
import { PlaywrightHost, osConnections } from './playwright-host.js';
import { PlaywrightInstaller, playwrightToolPort } from './playwright-auto.js';
import { NotStarted } from './not-started.js';
import { TerminalAsks } from './terminal-asks.js';
import { PhpPatchNotices } from './php-patch-keeper.js';
import { keptProcessesUnder, programsUnder } from './patch-replace.js';
import { langsOf } from './feature-toolchain.js';
import { appSenderId, appSenderLabel, type AppMessageMeta, type AppSource, restsUntilWork } from '../core/app-inbox.js';
import { nodePlaywrightFs, readyOnDisk } from './playwright-browsers.js';
import { PLAYWRIGHT_AUTO_INSTALL_ENV, autoInstallEnabled } from '../core/playwright-managed.js';
import { applyPlaywrightEnv, nodeToolchainFs, processEnv } from './toolchain-ops.js';
import { playwrightServerPort } from './playwright-server.js';
import { httpFetchOver, nodePhpVersionsFs } from './php-versions.js';
import { keepPhpCache, PhpCacheKeeper } from './php-cache.js';
import { toolchainTrash } from './tree-trash.js';
import { checkProviderHealth, locateProviderProgram, ProviderHealthBook, realProviderHealthPorts } from './provider-health.js';
import { SavedPath } from './saved-path.js';
import { AccountIdentityReader } from './account-identity.js';
import { claudePlanDisplay, withPlanDisplay } from './claude-plan-display.js';
import { headroomArrival, IdentityWatch, identityReadHooks } from './identity-watch.js';
import type { AccountRecord } from '../core/accounts.js';
import { afterSignedIn, LoginHost, statusCommandFor } from './login-host.js';
import { accountIdentityFrom, SIGNED_IN_AGAIN } from '../core/provider-login.js';
import { workstationKeyStore } from './workstation-identity.js';
import { WorkstationService } from './workstation-service.js';
import { setWin32ProcessReader } from '../core/process-tree.js';
import { restrictPrivateDirectories, sharedWindowsHelper } from './private-credentials.js';
import { writeTextPrivate } from './store.js';
import { openRelayMember, PopKeypair } from './relay-member.js';
import { connectableWorkstations, mintConnectGrant, relayHostPorts, startRelayHost, WorkstationRemovedError } from './tynn-network.js';
import { AgentToolCalls } from './mcp-interrupt.js';
import { testReadyDelayMs } from './host-wait-window.js';
import { RemoteBrowsers } from './remote-browsers.js';
import { siteDoor } from './relay-site.js';
import { DeviceLinkService } from './device-link-service.js';
import { CrossStationHost } from './cross-station-host.js';
import { ContactMail } from './contact-mail.js';
import { GuestMailHost } from './guest-mail-host.js';
import { GuestMailVisitor } from './guest-mail-visitor.js';
import { CAP_GUEST_MAIL } from '../core/guest-mail.js';
import { stationLinkOver } from './cross-station-link.js';
import { CAP_CROSS_STATION, CROSS_STATION_MAIL, sharedWorkspaceId } from '../core/cross-station.js';
import { deviceSocket } from './device-socket.js';
import { configWriter, removeEarlierStopHook, writeWorkspaceConfig } from './workspace-config-sync.js';
import { deviceTokenStore } from './device-tokens.js';
import { AddAgain } from './add-again.js';
import { KeyringService, restartBrowserOnUnlock } from './keyring-service.js';
import { hostTynnRecovery, wallClockJumps } from './host-tynn-recovery.js';
import { hostTynnPorts } from './host-tynn-account.js';
import { runningGenieVersion } from './genie-build-version.js';
import { ProxyMemory } from './proxy-memory.js';
import { TynnAccount } from './tynn-account.js';
import { TynnAccountService } from './tynn-account-service.js';
import { openSecretKeychain } from './file-secrets.js';
import { TYNN_HOST } from '../core/tynn.js';
import { startMachineStatus } from './managed-status.js';
import { MACHINE_ENV, MachineReport, MachineSignIn, machineTynnCalls, managedIdentityStore, managedMachineFrom, RemoteAccessReport } from './managed-machine.js';
import { procStart, readPtyLedger, reapLeftoverPtys, realReapPorts, writePtyLedger } from './pty-ledger.js';
import { AgentStoresService } from './agent-stores-host.js';
import { APPROVAL_SWEEP_MS, ApprovalQueue, SWITCH_ANSWERS } from './approval-queue.js';
import { importV1Inbox, importV1Knowledge, openAgentStores } from './agent-stores-open.js';
import { attentionLimitsFrom } from './attention-store.js';
import { startHostMcp, type HostMcp } from './host-mcp.js';
import { hostPluginTools } from './plugins-host.js';
import { MARKETPLACE_PAGE_BYTES, openMarketplacePlugins } from './marketplace-client.js';
import { marketplaceAtWork } from './marketplace-at-work.js';
import { MarketplaceHost } from './marketplace-host.js';
import { MARKETPLACE_ARCHIVE_BYTES } from './marketplace-archive.js';
import { CatalogService } from './catalog-host.js';
import { GAppBook } from './gapps-host.js';
import { GAppServer } from './gapp-server.js';
import { setOfferedFlowKinds } from '../core/flow-canvas.js';
import { flowPillSignals } from '../core/flow-pill-signals.js';
import { catalogFlowKinds } from '../core/catalog-projections.js';
import { hostCatalog } from './genie-catalog.js';
import { CAP_UPDATED_ON_TYNN, UPDATED_ON_TYNN, capability, catalogCapabilities, parseTrackBuild, remoteOffer } from '../core/protocol-version.js';
import { CAP_HOST_ERRORS } from '../core/host-errors.js';
import { HostErrors } from './host-errors.js';
import { PUBLISHER_KEYS } from '../core/plugin-keys.js';
import type { ForwardedToolCall } from './mcp-host-tools.js';
import type { McpToolResult } from '@particle-academy/prism-mcp';
import { readV1Knowledge } from './v1-import.js';
import { readV1Inbox } from './v1-inbox.js';
import { SettingsStore } from './settings-store.js';
import { ChatDraftStore } from './chat-draft-store.js';
import { readV1Settings } from './v1-settings.js';
import { PRIVATE_FILE, savesSettled, Store, writeJsonAtomic } from './store.js';
import { HostRegistry } from './host-registry.js';
import { HostCouncils, councilOwner } from './host-councils.js';
import { ownerCheckHere } from './owner-check.js';
import { CouncilPage, councilsOwnAnswers } from './council-page.js';
import { PinStore, pinsOwnAnswers } from './pin-store.js';
import { ModelServersHost, modelServersOwnAnswers } from './model-servers-host.js';
import { ModelServers } from './model-servers.js';
import { ServerRooms } from './server-rooms.js';
import { accessOwnAnswers, whoHasAccess } from './who-has-access.js';
import { contactsOwnAnswers, contactsPage } from './contacts-page.js';
import { makeCouncil } from './council-maker.js';
import { askedTogether, CouncilChanges } from './council-changes.js';
import { CouncilRequests, type CouncilRequestPorts } from './council-requests.js';
import { HelperLinks } from './helper-links.js';
import { CouncilError } from '../core/council/types.js';
import { workspaceEnv } from './workspace-env.js';
import { dotEnvTargets } from '../core/dotenv.js';
import { nodeIsDirectory, nodeMissingWorkspaces } from './missing-workspaces.js';
import { hostAgentWake, wireHostMailWake } from './host-mail-wake.js';
import { wireHostPlanKeepalive, type HostPlanKeepalive } from './host-plan-keepalive.js';
import { IssueWatchService, TynnBoardHub } from './issue-watch-host.js';
import { TYNN_ISSUES_FEED } from './tynn-issues-live.js';
import { TYNN_FEATURES_FEED } from './tynn-features-live.js';
import type { SocketLike } from './issue-watch-client.js';
import { dialTynnSocket } from './tynn-socket.js';
import { HOST_TYNN_TOO_OLD } from './tynn-too-old-latch.js';
import { tynnProjectIdOf } from '../core/issue-watch.js';
import { workspaceNameFor } from './workspace-names.js';
import { workspaceVerdicts } from './workspace-verdict.js';
import { gitTreeStatus } from './git-ports.js';
import { setThreadStoreSlowLog } from '../core/thread-store.js';
import { supervisorFailureWords } from '../core/supervisor-failure.js';
import { providerChoiceFile, setProviderChoiceFile } from './provider-choice.js';
import { hostProviderPrograms } from './host-provider-programs.js';
import { ScratchTerminals, scratchTerminalFor } from './scratch-terminal.js';
import { hostQuestionReads } from './host-question-reads.js';
import { hostShellFor } from './host-shell.js';
import { fileLockIdentityStatus, warmLockIdentity } from '@particle-academy/prism-harness';
import { lockIdentityLine } from './lock-identity-line.js';
import { repoStatus } from './repo-git.js';
import { saveChatUploads, uploadWorkspaceOf } from './chat-uploads.js';
import { hostWindowView, v1DatabaseFrom } from './host-window-view.js';
import { scheduleStagingSweep } from './host-staging-sweep.js';
import { browserDoorOf, hostOpensSite } from './host-browser.js';

/**
 * GENIE-HOST — the per-user host process (the host split, phase 1: `.ai/plans/genie-2-host-split-2026-10-31.md`).
 *
 * The owner, 2026-10-31: "the actions agents take should not be routed through my UI … All work should be handled on the
 * host side." This process runs every agent: its provider, its ACP parsing, its ledger, its thread writes, its
 * containment and the record of what it spawned. The window (Electron main) is a client of it over the engine protocol
 * (core/engine-protocol.ts) and keeps only a replica. A window that freezes, crashes or restarts does not stop an agent.
 *
 * Imports nothing from `electron`: it runs on Electron's binary as plain Node (`ELECTRON_RUN_AS_NODE=1`, started by
 * main/engine-launch.ts) and later on a standalone runtime (plan phase 6).
 *
 * Its files, in `<genieHome>/runtime/`:
 *  - `host.json`  — `{pid, endpoint, protocol, build, startedAt}`: how a window finds it and decides adopt/replace;
 *  - `host.token` — the token a window says in `hello` (0600; a new one per start);
 *  - `host.sock`  — the endpoint (not Windows, where it is a per-user named pipe).
 *
 * It exits when told to (`engine.shutdown`, SIGTERM), or once it has held nothing (core/host-idle.ts) and no window has been
 * connected for `GENIE_HOST_IDLE_MS` (10 minutes; `0` = never, for a host no window will come back to: genie-cloud's, P10;
 * never on a cloud workstation, Tynn #1567).
 *
 * It runs on Electron's binary as Node in the app, and on plain Node 22.13+ in genie-cloud's container (P10.1b): there, what
 * needs Electron — the Genie browser's process, and so `pages` — says it is not available on this host.
 */

const home = genieRoot();
const osaHome = osaHomeDir(home);
const runtime = runtimeDir(home);
const build = process.env.GENIE_HOST_BUILD ?? 'dev';
/**
 * The host-update row's mark (vite.main.config.ts): empty in every build that ships. Read through `typeof`: the tests run this
 * file from source (tsx), where nothing defines it.
 */
declare const __GENIE_TEST_HOST_MARK__: string | undefined;
const hostMark = typeof __GENIE_TEST_HOST_MARK__ === 'string' ? __GENIE_TEST_HOST_MARK__ : '';
/** This host's own version, from the folder it runs from: what Tynn's min_genie is held to. */
const hostGenieVersion = runningGenieVersion(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json'), build);
const hostAppVersion = build.includes('+') ? build.slice(0, build.lastIndexOf('+')) : build;
/** How long a stop waits for a reading of an account to end by itself: as long as for the agents, beside them (Tynn #1378). */
const QUIT_READING_MS = 10_000;
/** What this host can have — a window, the Genie browser, an elevation — from ONE helper: all three in the app, none on plain Node (genie-cloud). */
const capabilities = hostCapabilities();
const recordFile = join(runtime, 'host.json');
const tokenFile = join(runtime, 'host.token');

mkdirSync(runtime, { recursive: true });
// Off the host's thread (Tynn #548): a line is queued and written in order; an exit writes what is left.
const lifecycleLog = openLifecycleLog(runtime, { async: true });
// A thread-store step past STORE_SLOW_MS names itself here (Tynn #557): the next stall says which await it was.
setThreadStoreSlowLog(lifecycleLog);
setProviderChoiceFile(join(runtime, 'provider-programs.json'));
const say = (line: string): void => {
    console.log(`[genie-host] ${new Date().toISOString()} ${line}`);
};

// A fault in one agent's handling never takes every agent down with the process (main.ts's policy, the same here), and whoever has
// full control of this machine is told of it (Tynn #1362).
const hostErrors = new HostErrors({ host: hostname(), version: hostAppVersion });
hostErrors.install(process, say);

/** The Genie tool calls running for each agent, ended by its Interrupt (Tynn #702; mcp-interrupt.ts). */
const toolCalls = new AgentToolCalls();

const sleepFor = (ms: number): Promise<void> => (ms > 0 ? new Promise((done) => setTimeout(done, ms)) : Promise.resolve());

/** Longer than a save whose Windows helper hangs (windows-helper.ts), shorter than the launcher's own limit for a step that stands still (native/launcher/src/host.rs StopBounds). */
const SAVES_ON_STOP_MS = 30_000;
/** The longest the agents that come back wait for the limit on what is kept beside their chats (Tynn #1526). */
const TRIM_WAIT_MS = 3_000;

async function main(): Promise<void> {
    // FTS5 FIRST (P10.1b): a Node whose node:sqlite has none (before 22.16) refuses here, in words, with nothing bound.
    const noFts5 = fts5Refusal();
    if (noFts5 !== null) {
        say(noFts5);
        lifecycleLog(`host refused: ${noFts5}`);
        process.exit(1);
    }
    /*
     * WHERE SECRETS GO, chosen FIRST (P10.1a): the OS keychain, or with GENIE_SECRET_BACKEND=file the sealed files under
     * <root>/secrets (file-secrets.ts). A file backend that is misconfigured stops the host here, in words that say what to
     * fix, before it binds its endpoint: no window ever connects to a host that is about to exit, and it never runs on with
     * the other store, or with none.
     */
    const secrets = await openSecretKeychain(process.env, home);
    if (secrets.kind === 'refused') {
        say(secrets.reason);
        lifecycleLog(`host refused to start: ${secrets.reason}`);
        process.exit(1);
    }
    // WHO THIS MACHINE WAS GIVEN TO BE (Tynn #1567; managed-machine.ts): a cloud workstation's identity, read before the endpoint
    // as the secrets are, and taken out of what anything started here inherits. Null on a person's own computer.
    const given = await managedMachineFrom(process.env);
    if (given.kind === 'refused') {
        say(given.reason);
        lifecycleLog(`host refused to start: ${given.reason}`);
        process.exit(1);
    }
    const managed = given.kind === 'machine' ? given.machine : null;
    for (const name of MACHINE_ENV) delete process.env[name];
    const userKey = createHash('sha256').update(home).digest('hex').slice(0, 16);
    const endpoint = hostEndpoint(process.platform, runtime, userKey);
    // This machine's id (P7.3), read while the endpoint is bound: the attach below asks whether the root's machine files are this machine's.
    const thisMachineId = (): Promise<string | null> => readMachineId({ platform: process.platform, readFile: (path) => readFileText(path, 'utf8'), exec: (command, args) => execFileText(command, [...args], { timeoutMs: 10_000 }) });
    const machineIdRead = thisMachineId();

    // ONE HOST PER USER, by the endpoint: bound FIRST, before anything is swept or spawned. A second host finds it taken
    // and leaves the running one alone (Genie 1 genie#774: a second host over a live one took the fleet down).
    const server: Server = createServer();
    const bound = await listenOnce(server, endpoint);
    if (!bound) {
        say(`another host already serves ${endpoint}; this one exits`);
        process.exit(0);
    }
    if (process.platform !== 'win32') chmodSync(endpoint, 0o600);

    lifecycleLog(`host boot pid=${process.pid} build=${build} endpoint=${endpoint}`);
    lifecycleLog(`host genie version: ${hostGenieVersion ?? 'unknown'}`);
    // Which host code this is, for the host-update row (Tynn #1036 P6-2): the update's build has a mark, the base's none.
    if (hostMark !== '') lifecycleLog(`host build mark: ${hostMark}`);
    // ITS START, SAID AS IT GOES (Tynn #1153): the launcher waits for as long as this moves (core/start-progress.ts).
    const starting = startProgress(runtime, { pid: process.pid, now: Date.now, write: (file, text) => { const temp = `${file}.${process.pid}.tmp`; writeFileSync(temp, text); renameOverSync(temp, file); }, remove: (file) => rmSync(file, { force: true }) });
    starting.step('begin');
    // THE PIPE ANSWERS ITS OWN USER ONLY (Tynn #398; host-pipe-acl.ts): on Windows, before host.json names it to anyone.
    const pipeAcl = await restrictHostPipe(server, endpoint);
    if (pipeAcl?.ok === true) lifecycleLog(`host pipe: its user and SYSTEM only (${pipeAcl.sddl})`);
    else if (pipeAcl) { say(`the host pipe keeps Windows' default access: ${pipeAcl.reason}`); lifecycleLog(`host pipe: NOT restricted: ${pipeAcl.reason}`); }
    // Who may still be writing (Tynn #1338; below), read before the attach moves another machine's records away.
    const writersBefore = { hosts: previousHosts(), window: windowRecord(home) };
    // THE DATA ROOT, ATTACHED TO THIS MACHINE (P7.2, P7.3; data-root.ts), by the host that holds the endpoint and before any machine file is read:
    // another machine's machine files are moved away, and the manifest (what is state, what is this machine's) is written.
    const attached = await attachDataRoot(home, { build, machine: machineMarkOf(await machineIdRead), log: (line) => { say(line); lifecycleLog(line); } })
        .catch((error: unknown) => { const line = `data root: not attached: ${error instanceof Error ? error.message : String(error)}`; say(line); lifecycleLog(line); return { kind: 'first' as const, moved: [], notRemoved: [], swept: Promise.resolve() }; });
    void attached.swept;
    // WHAT A GENIE ENDED DURING A SAVE LEFT (Tynn #1338; ended-writes.ts): said to be over here, before any private file is opened, and cleared as each is first read or saved.
    await noteEndedWrites({ home, attached: attached.kind, ...writersBefore, log: (line) => { say(line); lifecycleLog(line); } })
        .catch((error: unknown) => { lifecycleLog(`unfinished saves: not looked at: ${error instanceof Error ? error.message : String(error)}`); });
    // THIS HOST'S TOOLCHAIN ENVIRONMENT, BEFORE ANYTHING IS SPAWNED (its spawn hosts, sessions, kept processes, sites): the
    // launcher starts the host now (Launcher L4), so nothing hands it a client's restored process.env any more. Without this,
    // a restarted host gave its agents and processes no PLAYWRIGHT_BROWSERS_PATH, PATH order or PHP ini (beta.67 regression).
    restoreHostEnvironment(home);
    /*
     * SAFE MODE (Tynn #386; safe-mode-host.ts), opened here: only the host that holds the endpoint reads and removes the
     * clean-exit marker (a second host exited above, touching nothing). With no marker the last run did not end cleanly,
     * and NOTHING starts by itself — every automatic start below asks it: the mail wake and IssueWatch's push, the
     * flows, the scheduled tasks, the kept processes, the sites, the engines; and the window's boot restore, over the link.
     */
    // Its cause (cut 3): the newest crash record since the previous host started — its host.json is still here until this one writes its own.
    // Its beat written off this host's thread (Tynn #538): a synchronous one held it 233 ms under a build's disk load.
    // The clean end of the run before stays until this host SERVES (Tynn #1153): a launcher that ends it before that starts the
    // build before it, and that one is not after a crash. An exit of its own before then is one, and takes the marker along.
    const safeMode = SafeMode.open(runtime, { asyncBeat: true, unattended: managed !== null, untilServed: build, machineBootedAt: () => Date.now() - uptime() * 1000, log: (line) => { say(line); lifecycleLog(line); }, cause: () => previousRunCause(join(runtime, 'crash'), parseHostRecord(readOrNull(recordFile))?.startedAt ?? null) });
    process.once('exit', () => safeMode.endedBeforeServing());
    neverBegan = () => { safeMode.neverBegan(); };
    const safeNow = () => safeMode.active();
    // THE CRASH STATE (Tynn #386): the previous run's newest record (its host.json is still the old one here) and, after a
    // hang, the reopened window's notice; local windows are told both (crash-state-host.ts).
    const crashState = new CrashStateHost(previousRunRecord(join(runtime, 'crash'), parseHostRecord(readOrNull(recordFile))?.startedAt ?? null));
    // THE KEYCHAIN (P3.4 cut a): said in the log, off the boot path. No OS keychain refuses secrets; it never stops the host.
    const keychain = secrets.keychain;
    // WHAT COULD NOT BE RESTORED (P7.3; attach-host.ts), opened before the mail service and proof-of-done make their keys again.
    const attachHost = await AttachHost.open({
        file: join(runtime, 'attach-report.json'),
        attach: attached,
        secrets: keychain,
        mailInboxIds: async () => { const book = JSON.parse(await readFileText(join(runtime, 'mail-inboxes.json'), 'utf8')) as { inboxes?: Array<{ id?: unknown; name?: unknown }> }; return (book.inboxes ?? []).filter((i) => i.name === 'default' && typeof i.id === 'string').map((i) => i.id as string); },
        log: (line) => { say(line); lifecycleLog(line); },
    });
    const keychainOpening = openHostKeychain({ keychain, backend: secrets.kind });
    void keychainOpening.then((opened) => { const line = `keychain: ${opened.state()}`; say(line); lifecycleLog(line); }, (error: unknown) => { const line = `keychain: could not open: ${error instanceof Error ? error.message : String(error)}`; say(line); lifecycleLog(line); });
    /*
     * THE SPAWN LEDGER AND ITS SWEEP, here now (they were main.ts's): what a previous host left running — a crash, a
     * kill, an installer — is ended BEFORE any agent starts, from the record only (pid, start time and name must match).
     * A window that adopts a live host never sweeps: that would end the host's own providers.
     */
    // On Windows, one long-lived PowerShell for this host's process readings and its private files (windows-helper.ts). It ends when this process does, however it does.
    if (process.platform === 'win32') setWin32ProcessReader((script) => { const helper = sharedWindowsHelper(); return helper ? helper.run(script).completed.then((r) => r.stdout) : Promise.reject(new Error('no helper')); });
    // prism-harness 0.10.3's lock identity (a CIM query on Windows), read ASYNCHRONOUSLY and started now; awaited below,
    // before the session host takes work, so no thread write ever pays for it. A failed read follows the SDK's own retry.
    const lockIdentity = warmLockIdentity().catch((error: unknown) => { lifecycleLog(`lock identity unread: ${error instanceof Error ? error.message : String(error)}`); });
    const spawnLedger = SpawnLedger.open(join(runtime, 'children.json'), randomUUID());
    spawnLedger.sweep(systemProcessTree, lifecycleLog);
    // prism-acp's supervisor (a Job Object on Windows) before any agent starts: a provider is never run uncontained.
    const supervisor = await prepareGenieSupervisor().catch((error: unknown) => {
        const why = supervisorFailureWords(error) ?? (error instanceof Error ? error.message : String(error));
        lifecycleLog(`containment unready reason=${why}`);
        say(`agents cannot start contained: ${why}`);
        return null;
    });
    // Said when it is ready, naming the file (beta.61.1): the packaged CI check reads it.
    if (supervisor !== null) lifecycleLog(`containment ready supervisor=${supervisor}`);
    // What other supervisor sources left beside it is removed off the start path — never what a running process uses.
    if (supervisor !== null) {
        void removeStaleSupervisorBuilds(runtime, { runningImages: supervisorImagesRunning }).then(
            (sweep) => { for (const path of sweep.removed) lifecycleLog(`supervisor stale removed path=${path}`); },
            (error: unknown) => lifecycleLog(`supervisor stale sweep failed reason=${error instanceof Error ? error.message : String(error)}`),
        );
    }

    const token = randomBytes(32).toString('hex');
    let shuttingDown = false;
    /** What Tynn has for this machine's agents, once the registry is up. */
    let agentSettingsNow: AgentSyncQueue | null = null;
    let lastBusy = Date.now();
    // The spawn-host children (the host split, P2.1), bound late: they and the engine server refer to each other.
    let relay: SpawnRelay | null = null;
    /*
     * THE FILE WATCHER AND GIT (the host split, P2.2; plan §11b): one watcher per workspace while a window's view holds
     * it, one batch per 250 ms to the windows watching, git once per batch. Here, so none of it runs in the window.
     */
    let files: FilesWatchHub | null = null;
    /*
     * THE STORES AGENTS WRITE TO, AND GENIE'S MCP SERVER (the host split, P3.1; plan §11d): their one writer is this host,
     * so an agent's agentinbox, ForceTheQuestion, imDone, lists, plan and knowledge work with or without a window.
     */
    // AgentInbox's automatic reply to a paused recipient (genie#1515) reads this host's live sessions: bound once they exist.
    let sessionsForInbox: SessionHost | null = null;
    const inboxSessionNow = (id: AgentId) => (sessionsForInbox === null ? null : inboxSessionOf(hostRegistry.find(id), sessionsForInbox.probe(id)));
    // WHO THE PERSON STOPPED (Tynn #1771): nothing but the person starts it, and whoever writes to it is told.
    const stoppedByPerson = StoppedByPerson.open(home, say);
    /** The person writes to it themselves: that starts one they stopped, and nothing sent leaves it as it was. */
    const personWrites = (agentId: string): (() => void) => { if (!stoppedByPerson.has(agentId)) return () => undefined; stoppedByPerson.clear(agentId); return () => { stoppedByPerson.mark(agentId); }; };
    const cannotReceive = (agentId: string): string | null => (stoppedByPerson.has(agentId) ? 'the person stopped it' : inboxAgentPaused(inboxSessionNow(agentId as AgentId)) ? 'its provider has it paused' : null);
    // THE SETTINGS AND THE CHAT DRAFTS (P3.2): one file each, one writer — this host. Every window a replica; hot-swap kept.
    // Opened before the stores: attention keeps as much finished history as they say (Tynn #549).
    // WHAT A START SPENDS ITS TIME ON (Tynn #700): each step up to serving, in the lifecycle log, with when it ended.
    const bootStarted = Date.now();
    let stepAt = bootStarted;
    const bootStep = (name: string, since: number): void => { const at = Date.now(); lifecycleLog(`boot step=${name} ms=${at - since} at=${at - bootStarted}`); stepAt = at; starting.step(name); };
    const settings = await SettingsStore.open(home);
    bootStep('settings', stepAt);
    /*
     * THE ACTIVITY HISTORY (Tynn #1139, issue #826): what sounded, kept by this host — not by each window — so it survives a
     * restart of the window or of this host, and every window shows the same rows and the same seen state. Its recorder
     * hears the events here, as they happen, with the context they had then (main/activity-log-host.ts): the engine's
     * callbacks, the registry's snapshots and the toolchain's readings, each wired where it is made below.
     */
    const activityLog = await ActivityLogStore.open(join(home, 'activity-log.json'), { log: (line) => { say(`activity: ${line}`); lifecycleLog(`activity: ${line}`); } });
    // An agent as its Dashboard row says it NOW (its last answer, its plan's step): bound once the registry exists.
    let activityAgentNow: (agentId: string) => CueAgent | undefined = () => undefined;
    const activityRecorder = new ActivityRecorder({ store: activityLog, settings: () => settings.snapshot(), agent: (agentId) => activityAgentNow(agentId) });
    // The test VMs' door only (GENIE_PAGE_PROBE, as the window's): a probe's action or alert, recorded as a real one is.
    const activityPort = activityLogPortOf(activityLog, process.env.GENIE_PAGE_PROBE === '1' ? (input) => activityRecorder.probe(input) : undefined);
    // The host's account book (S1). Existing provider homes remain references, never read or moved.
    const accounts = await AccountsHost.open({ root: home, legacyHomes: legacyProviderHomes() });
    // Every Claude account directory Genie made, kept in step: its history shared, its cleanupPeriodDays the default's (Tynn #1011).
    accounts.syncClaudeDirs();
    // Every Codex one too: its conversations still the main account's (Tynn #1190).
    for (const line of accounts.syncCodexDirs()) say(`accounts: ${line}`);
    // Claude Code deletes old chats by itself: the dates of the agents' own are kept fresh (Tynn #1286).
    const claudeHomes = (): string[] => [legacyProviderHomes().claude, ...accounts.list().flatMap((a) => (a.provider === 'claude' && a.configDir !== undefined ? [a.configDir] : []))];
    const agentHomes = () => ({ claude: claudeHomes(), codex: [legacyProviderHomes().codex, ...accounts.list().flatMap((a) => (a.provider === 'codex' && a.configDir !== undefined ? [a.configDir] : []))] });
    const chatDates = new ChatDates({
        store: () => accounts.chatPlaces('claude').store,
        agents: () => hostRegistry.everyAgent(),
        retention: () => claudeRetentionFiles(claudeHomes()),
        log: (line) => { say(line); },
    });
    // Chats are the machine's (Tynn #1244): what a start, a move and Take Over do before they look for one.
    const agentChats = new AgentChats({
        fresh: (id) => { void chatDates.before(id); },
        places: (provider) => accounts.chatPlaces(provider),
        join: (account, free) => { if (account.configDir !== undefined) (account.provider === 'codex' ? accounts.prepareCodexDir(account.configDir, free) : accounts.prepareClaudeDir(account.configDir, free)); },
        log: (line) => { say(line); },
    });
    // The person's settings that follow a switch (Tynn #1182): each account's folder matched to the choice, now and before each launch.
    const settingsFollow = new SettingsFollow({
        main: (provider) => (isAcpProvider(provider) ? legacyProviderHomes()[provider] : null),
        accounts: () => accounts.list(),
        activeId: (provider) => (isAcpProvider(provider) ? accounts.activeFor(provider).id : ''),
        setting: (key) => settings.snapshot()[key],
        save: (key, value) => settings.set(key, value),
        log: (line) => { say(line); },
    });
    settingsFollow.prepareAll();
    const own = await openAgentStores(home, () => new Date().toISOString(), (id) => (stoppedByPerson.has(id) ? { stoppedByPerson: true } : inboxSessionNow(id)), () => attentionLimitsFrom(settings.snapshot()));
    const drafts = await ChatDraftStore.open(home);
    bootStep('agent stores', stepAt);
    // THE REGISTRY'S FILES (P3.2): this host writes them (windows through it) and reads them for its own tools and approvals.
    const registryStore = new Store(home);
    // What a quit or an upgrade recorded is KEPT in safe mode (never taken), and listed on the banner with its own Start.
    if (safeMode.active()) void Promise.all([registryStore.readRunningAtQuit(), registryStore.readInterruptedAtQuit()]).then(([running, interrupted]) => safeMode.wasRunning([...running, ...interrupted]), () => {});
    /** Set once the phone registry is built, below: a notice said before then has no snapshot to push yet. */
    let phoneRegistryNow: Registry | null = null;
    const hostRegistry = new HostRegistry(registryStore);
    await hostRegistry.refresh();
    // Before any agent comes back, and again while Genie runs (Tynn #1286).
    void chatDates.look();
    setInterval(() => { void chatDates.look(); }, CHAT_DATE_LOOK_MS).unref();
    const savedServers = new ModelServers({ file: join(runtime, 'model-servers.json'), secrets: keychain, backend: secrets.kind, log: say });
    /** The model servers a person added (Tynn #1610): on this machine, whichever account is active. */
    const modelServers = new ModelServersHost({ servers: savedServers, rooms: new ServerRooms({ servers: savedServers, folder: join(runtime, 'model-server-names'), log: say }) });
    // What is pinned for the person (Tynn #1611): this machine's, whichever account is active.
    const pins = await PinStore.open({
        home, log: say, agent: (id) => { const a = hostRegistry.anyAgent(id); return a ? { name: a.name, workspaceId: a.workspaceId } : null; },
        workspaceName: (id) => { const w = hostRegistry.workspace(id); return w ? workspaceNameFor(w.path) : null; },
        tell: (agentId, text) => own.inbox.send({ from: HUMAN, to: agentId as AgentId, text }),
    });
    // A workspace whose folder is gone is flagged missing, never dropped (P7): looked at now, at each registry write and on a timer.
    const missingWorkspaces = nodeMissingWorkspaces(() => hostRegistry.workspaceStates(), say);
    missingWorkspaces.onChange(() => { phoneRegistryNow?.touch(); });
    void missingWorkspaces.start();
    bootStep('registry', stepAt);
    /*
     * THE START'S DUE CLI UPDATES, BESIDE THE START (Tynn #1067; the owner: "the genie should be handling cli upgrades
     * automatically on startup"). Begun here and never waited for (Tynn #1153, issue #840): they used to come before this host
     * served, took 55 s on the owner's machine, and the launcher ends a host that has not answered in 60 s. Every launcher
     * installed today does, on every start, so nothing that can take long may come before serving. No agent runs yet, and each
     * provider is HELD until it is settled, so a CLI is still never replaced with an agent on it. The updates are the
     * toolchain's own (the program the agents run). PHP's security patches are the live pass's (`phpPatchPass`, below), which
     * restarts the sites onto them.
     */
    const providerHold = new ProviderHold((provider) => {
        lifecycleLog(`provider ${provider}: may start`);
        // Whoever asked for one of its agents meanwhile was told it starts by itself.
        if (!shuttingDown) sessionsForInbox?.launchUnblocked();
        // The words beside the agents about to start (Tynn #1164).
    }, () => { phoneRegistryNow?.touch(); });
    /*
     * NOR WITHOUT GENIE'S OWN MCP (Tynn #1230): every agent is held until that server has answered (host-mcp.ts), and starts by
     * itself then. A server that cannot listen keeps trying, and what the agents wait for says why.
     */
    const mcpHold = heldForMcp(new ProviderHold(() => {
        lifecycleLog('genie mcp: serving; agents may start');
        if (!shuttingDown) sessionsForInbox?.launchUnblocked();
    }, () => { phoneRegistryNow?.touch(); }));
    /** Told once Genie's MCP serves: the workspace sync writes what it could not. */
    const onMcpServing = new Set<() => void>();
    // GENIE'S OWN RUNS OF THOSE CLIs (Tynn #1163): usage, who is signed in, identity, models, health. Each waits while its CLI may
    // be being replaced, and an update waits for, then ends, those running: one left running failed the update as in use.
    const cliReadings = new CliReadings(providerHold, (line) => { say(line); lifecycleLog(line); }, () => { if (!shuttingDown) sessionsForInbox?.launchUnblocked(); });
    /** The folder a run of Claude Code for that account is in (Tynn #1378): one reading at a time, and none beside its agents. Codex's are not kept apart. */
    const readingFolder = (account: Pick<AccountRecord, 'provider' | 'configDir'>): string | null | undefined => (account.provider === 'claude' ? claudeLaunchConfigDir(account) : undefined);
    const folderFree = async (account: Pick<AccountRecord, 'provider' | 'configDir'>): Promise<void> => { const dir = readingFolder(account); if (dir !== undefined) await cliReadings.clear('claude', dir); };
    // One installed since this host began is found, and started, on the PATH Windows has saved.
    const savedPath = new SavedPath({ platform: process.platform as 'win32' | 'darwin' | 'linux', env: processEnv, run: execFileRunner, now: Date.now });
    const measureProvider = (provider: AcpProvider, signal?: AbortSignal) => savedPath.check(() => checkProviderHealth(provider, realProviderHealthPorts(signal === undefined ? execFileRunner : (binary, args, options) => execFileRunner(binary, args, { ...options, signal })), accounts.activeFor(provider)), (health) => health.fault === 'missing');
    // WHAT MAY NOT RUN BESIDE WHAT ON THIS MACHINE'S TOOLS (Tynn #1369): one for the whole host. Whoever waits is told for what.
    const toolLanes = new WorkLanes((says) => { hostFeatures?.laneSays(says); }, (line) => { lifecycleLog(line); });
    /** A toolchain whose update or repair of an agent CLI has it to itself. */
    const withCliReadings = (toolchain: ReturnType<typeof nativeFeatureToolchain>): ReturnType<typeof nativeFeatureToolchain> => ({
        ...toolchain,
        update: (tool, version, progress, elevate, options) => {
            const provider = START_PROVIDERS.find((p) => PROVIDER_TOOL[p] === tool);
            const run = () => toolchain.update(tool, version, progress, elevate, options);
            return provider === undefined ? run() : cliReadings.updating(provider, `Genie is updating ${providerName(provider)}; this agent starts by itself when that is done.`, run, () => progress?.(`Waiting for Genie to finish reading ${providerName(provider)}`));
        },
        ...(toolchain.repairCli ? { repairCli: (provider, progress) => cliReadings.updating(provider, `Genie is repairing ${providerName(provider)}; this agent starts by itself when that is done.`, () => toolchain.repairCli!(provider, progress), () => progress(`Waiting for Genie to finish reading ${providerName(provider)}`)) } : {}),
    });
    /** Where each agent the last host stopped is now (Tynn #1153), for `engine.activity` and beside its row (Tynn #1164). */
    /** Told as one that the last host stopped comes back, or does not (Tynn #1146). */
    const whenBack: Array<() => void> = [];
    const restoreStates = new RestoreStates({ running: (id) => sessionsForInbox?.probe(id as AgentId)?.running === true, name: (id) => hostRegistry.find(id as AgentId)?.name ?? id, safeMode: safeNow, stoppedByPerson: (id) => stoppedByPerson.has(id), held: (id) => sessionsForInbox?.startHeld(id as AgentId) === true, changed: () => { for (const told of whenBack) told(); } });
    for (const provider of START_PROVIDERS) providerHold.hold(provider, `Genie is checking ${providerName(provider)} for an update; this agent starts by itself when that is done.`);
    // Opened here, before the start's updates (Tynn #1067), so what they read takes the OS's proxy routes like every other.
    const proxyMemory = ProxyMemory.open(join(runtime, 'host-proxy.json'), say);
    // PHP SECURITY PATCHES (Tynn #1066): what Genie installed by itself, or could not, as the person's Deck items.
    const phpPatchNotices = new PhpPatchNotices(() => Date.now());
    // THE SECURITY ALERTS (Tynn #1118, #1195): fed by IssueWatch below, and by an agent's `checkIssues` handled.
    const securityNoticesFile = join(home, 'security-notices.json');
    const securityNotices = new SecurityNoticeBook({
        load: () => { try { return JSON.parse(readFileSync(securityNoticesFile, 'utf8')); } catch { return null; } },
        save: (file) => { try { writeFileSync(securityNoticesFile, JSON.stringify(file)); } catch (error) { say(`security alerts: could not save the notices: ${error instanceof Error ? error.message : String(error)}`); } },
    });
    {
        const startupHealth = new ProviderHealthBook(async (provider) => {
            if (!isAcpProvider(provider)) throw new Error('Unknown provider account');
            return measureProvider(provider);
        }, say);
        // The host's own HTTPS (host-https-fetch.ts: the OS's roots and proxy routes), never Node's plain fetch.
        const startupMemory = await proxyMemory;
        const startupRoutes = (url: string) => startupMemory?.routesFor(url) ?? [{ kind: 'direct' as const }];
        const startupToolchain = nativeFeatureToolchain({ home, lanes: toolLanes, providerHealth: startupHealth, busy: () => {},
            download: featureDownload({ proxyRoutes: startupRoutes }),
            activity: async () => ({ sessions: [], processes: [], engines: [] }) });
        const startupSend = hostHttpsFetch({ proxyRoutes: startupRoutes, log: say });
        void applyStartupUpdates({
            runtime,
            toolchain: withCliReadings(startupToolchain),
            hold: providerHold,
            stopping: () => shuttingDown,
            check: (provider) => startupHealth.refresh(provider),
            fetchJson: async (url) => {
                const res = await startupSend(url, { method: 'GET', headers: { Accept: 'application/json', 'User-Agent': 'Genie' }, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15_000) });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return JSON.parse(await res.text()) as unknown;
            },
            log: (line) => { say(line); lifecycleLog(line); },
            env: process.env,
            safeMode: safeNow(),
        }).catch((error: unknown) => { const line = `startup updates: stopped: ${error instanceof Error ? error.message : String(error)}`; say(line); lifecycleLog(line); for (const provider of START_PROVIDERS) providerHold.release(provider); });
    }
    const hiddenWorkspaces = () => hostRegistry.workspaceStates().filter((w) => w.asleep === true).map((w) => w.id);
    own.knowledge.setHiddenWorkspaces(hiddenWorkspaces);
    own.inbox.setVisibility((message) => hostRegistry.mailParticipantVisible(message.from) && hostRegistry.mailParticipantVisible(message.to), () => hostRegistry.mailVisibilityVersion());
    let engineRef: SessionEngineServer | null = null;
    let hostFeatures: HostFeatures | null = null;
    const featureCallers = new FeatureCallers();
    /*
     * THIS MACHINE'S WINDOWS ARE SERVED HERE (Tynn #898 step 2d-4b): each window's protocol connection, tunnelled over its
     * process's engine link, joins the remote hub below as this machine's own window. A tunnelled connection's feature
     * effects (a page to open, a sign-in, the browser pane) are asked of the window process that owns it.
     */
    const protocolTunnels = new ProtocolTunnels({
        onBound: (connectionId, binding, browser) => {
            featureCallers.bindConnection(connectionId, binding.owner, (id, method, args) => (engineRef ? engineRef.featureEffect(binding.owner, id, method, args) : Promise.reject(new Error('Genie’s window link is not ready'))));
            featureCallers.connectionBrowser(connectionId, browser);
        },
        onUnbound: (connectionId) => { featureCallers.unbindConnection(connectionId); },
        onBrowser: (connectionId, browser) => { featureCallers.connectionBrowser(connectionId, browser); hostFeatures?.invalidate(); },
        // The window's "the page came back" notice (gate renderer-crash B3/B4), or its own errors (Tynn #1361): its snapshot is pushed again, with it.
        onNotice: () => { phoneRegistryNow?.touch(); },
    });
    const featureChanges = new Set<() => void>();
    const featureChanged = () => { for (const listener of featureChanges) listener(); };
    const approvals = new ApprovalQueue({
        autoApproved: (caller) => hostRegistry.listAgents().some((a) => a.id === caller.agentId && a.autoApprove === true),
        granted: (caller, action) => {
            const flag = SWITCH_ANSWERS[action];
            return flag !== undefined && hostRegistry.listAgents().some((a) => a.id === caller.agentId && a[flag] === true);
        },
    });
    // THE APPROVAL'S OWN EXPIRY, ENFORCED (Tynn #1006): an ask nobody answers in 30 minutes expires, and the person and the
    // agent are told so. It was never swept before, so a pending ask waited for ever.
    const approvalSweep = setInterval(() => { approvals.sweep(); }, APPROVAL_SWEEP_MS);
    approvalSweep.unref();
    // The agent's calls while a window runs them (P3.1): a window tool's approval in this queue ends with its call (genie#1360).
    const forwardedCalls = new Map<string, import('./mcp-tools.js').McpCall>();
    const stores = new AgentStoresService({ ...own, approvals, settings, drafts, registry: { store: registryStore, model: hostRegistry } }, { forwardedCall: (id) => forwardedCalls.get(id) });
    // THE REGISTRY, AS MAIN'S OWN CLIENT READS, WATCHES AND WRITES IT (Tynn #1007, 2g-4e): a new revision each time its files
    // are written, by whoever (a window, this host's own registry), on registry.watch; main's window registry reads them
    // again. Built here, from the start, as the engine link's store calls were: main's registry loads before this host's
    // own answers are built, so its RemoteHost answers these itself (remote-access-host.ts `registry`, `own`).
    const registryWatch = registryWatchFeed({ dropped: () => registryStore.dropped, onWritten: (listener) => stores.onEvent((event) => { if (event.store === 'registry') listener(); }) });
    const registryAnswers = hostRegistryAnswers({ call: (method, args) => stores.call('registry', method, args), dropped: () => registryStore.dropped }, registryWatch);
    // EVERY CHAT'S UNSENT DRAFT GOES WITH ITS AGENT (genie#1261; Tynn #997, 2g-4a): pruned here, over the roster loaded above, then
    // on each registry write whose roster changed. Sent when the roster changes, never on every snapshot.
    await hostDraftPrune({
        agents: () => hostRegistry.listAgents().map((a) => a.id),
        drafts,
        onRegistryWritten: (listener) => stores.onEvent((event) => { if (event.store === 'registry') listener(); }),
        log: say,
    });
    // And so do the links to its helpers (Tynn #1426); those of an agent in a hibernated workspace stay.
    const helperLinks = new HelperLinks(home, say);
    await helperLinks.follow((id) => hostRegistry.goneForGood(id), (listener) => { stores.onEvent((event) => { if (event.store === 'registry') void listener(); }); });
    let mcp: HostMcp | null = null;
    let v1Done = false;
    /** Stops the old-staging sweep (Tynn #955); a no-op until it is scheduled after boot, so a shutdown before then has nothing to stop. */
    let stopStagingSweep = (): void => {};
    let stopScratchSweep = (): void => {};
    /** Genie 1's database, as the window located it (Electron's userData; v1Import below): its record of this machine. */
    let v1DatabasePath: string | null = null;
    /*
     * THE PROCESS SUPERVISOR (P3.3b; plan §11e, decision 1a): sites' servers, queue workers, kept processes and the front
     * door, under THIS process — their restart policy and their logs run here, so a crashed queue worker restarts with the
     * UI closed. Its ptys are the `supervised` spawn-host child's, reached by a client inside this host (never a window).
     */
    const supervisedClient = new SpawnHostClient({ entry: '', link: { send: (frame) => relay?.send('supervised', frame) }, log: lifecycleLog });
    const processSupervisor = new ProcessSupervisor(
        supervisedClient.ptyPort(),
        { now: () => Date.now(), schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } },
        { pidAlive },
    );
    processSupervisor.watchLiveness();
    /**
     * The `supervised` child's link: up once it is ready and reconciled, down when it exits (or while it never came up).
     * Streams started there wait for it, and while it is down Hosting says the engines' live status is paused.
     */
    const supervisedLink = new LinkGate();
    const supervisedStream = supervisedLink.stream(supervisedClient.stream);
    /*
     * GENIE'S HOSTING (the host split, P5a): the front door, the service engines and the site routes are built HERE, under
     * this host's supervisor, so sites stay served and routed with the UI closed; windows read the front door on
     * frontdoor.watch and drive the sites and services over the protocol (features.snapshot/act). This host never raises an
     * OS prompt itself: an elevation is asked of a connected window, and with none it waits (WindowElevation).
     */
    /*
     * ELEVATION ON LINUX, ASKED IN THE CLIENT THAT CLICKED (Tynn #973): the password prompt goes to that one connection
     * (RemoteHost.promptTo), its answer counts from it alone, and the host runs the batch with `sudo -S -k` and the password
     * on stdin, one batch at a time (main/linux-elevation.ts). Not pkexec: omarchy-genie has no polkit agent to ask. Made
     * before the hosting, whose hosts write and trust install go through it too; the RemoteHost it sends through is opened
     * later, and until then nobody is connected to ask.
     */
    let promptHost: RemoteHost | null = null;
    const elevationBroker = new ElevationBroker({
        send: (connectionId, event) => promptHost?.promptTo(connectionId, ELEVATION_EVENT, event) ?? false,
        capable: (connectionId, purpose) => promptHost?.canPrompt(connectionId, purpose) ?? false,
    });
    const elevationRun = serialized((job: { batch: ElevatedBatch; ask: AskPassword }) => runElevatedWithPassword(job.batch, { ask: job.ask, spawn: realSudoSpawn, sudo: realSudoPath(), log: lifecycleLog }));
    const hostElevation = {
        elevateFor: (context: CallContext): Elevate | undefined => (process.platform === 'linux' ? (batch) => elevationRun({ batch, ask: elevationBroker.askerFor(context) }) : undefined),
        answer: (connectionId: string, id: unknown, password: unknown) => elevationBroker.answer(connectionId, id, password),
        dropConnection: (connectionId: string) => elevationBroker.dropConnection(connectionId),
    };
    /** Linux: the hosting's elevation asks this machine's own window, as it always did, now in Genie's prompt (Tynn #973). */
    const linuxHostingElevate = async (steps: readonly PrivilegedStep[]): Promise<ElevationOutcome> => {
        const connectionId = promptHost?.localPromptConnection() ?? null;
        const result = await elevationRun({ batch: privilegedBatch(steps), ask: elevationBroker.askerFor(connectionId === null ? null : { connectionId, isOwner: true, workspaceId: null, readonly: false }) });
        return privilegedOutcome(result, steps);
    };
    const hostingElevation = new WindowElevation({
        connected: () => (process.platform === 'linux' ? promptHost?.localPromptConnection() != null : engineRef?.localWindowConnected() ?? false),
        ask: (steps) => (process.platform === 'linux' ? linuxHostingElevate(steps) : engineRef ? engineRef.elevate(steps) : Promise.reject(new Error('no Genie window is connected'))),
        elevation: capabilities.elevation,
    });
    /*
     * THE APP DOOR (genie#1345; P5a.2 ruling 3): the door apps and scripts post through, and its keys — one writer of
     * app-inbox.json — run HERE, so every site's and kept process's credential is minted here, with or without a window,
     * and the door that accepts it is up as long as the host is. Before the hosting: a site started at boot gets one.
     */
    let hostingNow: HostingStack | null = null;
    const appInboxDoor = await AppInboxHost.start({
        home,
        inbox: own.inbox,
        roster: () => hostRegistry.listAgents(),
        slugs: () => hostRegistry.workspaceSlugs(),
        defaultAgentOf: (workspaceId) => hostRegistry.defaultAgentOf(workspaceId),
        refusalForRecipient: (text, workspaceId) => hostRegistry.mailRefusal(text, workspaceId),
        enabled: (workspaceId) => settings.snapshotFor(workspaceId).app_inbox !== false,
        siteHosts: (workspaceId) => hostingNow?.sites.list(workspaceId).map((s) => s.host) ?? [],
        workspaces: () => hostRegistry.listWorkspaces().map((w) => w.id),
        log: (line) => { say(line); lifecycleLog(line); },
    });
    bootStep('app door', stepAt);
    const workspacesListeners = new Set<() => void>();
    stores.onEvent((event) => {
        if (event.store !== 'registry') return;
        void stores.registrySettled().then(() => { for (const l of [...workspacesListeners]) l(); });
    });
    let hosting: HostingStack | null = null;
    /** GApps v2 V4: the server of installed apps, once the book is open; the front door asks it for their routes. */
    let gappServer: GAppServer | null = null;
    const gappRouteListeners = new Set<() => void>();
    /** Genie Mail G5: the process book, once open, whose running processes restart with new mail credentials. */
    let mailProcessBook: ProcessBook | null = null;
    /** The running agents compared with their workspace's verdict (genie#1519): bound once the sessions exist. */
    let hostVerdicts: TrustVerdicts | null = null;
    try {
        hosting = await composeHosting({
            gappRoutes: () => gappServer?.routes() ?? [],
            onGappRoutesChange: (listener) => { gappRouteListeners.add(listener); },
            // THE HOST OWNS TRUST (genie#1519): the record and the verdicts are this host's, beside the sites that read them.
            onTrustVerdict: (workspaceId) => hostVerdicts?.changed(workspaceId),
            ...(await hostHostingOptions(hostMachinePaths(process.env, home), say)),
            // ONE OWNER FOR EVERY PROCESS THE HOST STARTS: `docker events` runs under this host's `supervised` spawn-host
            // child, which ends its streams when this host dies however it dies (spawn-host.ts). Started by the host itself,
            // it was orphaned on Linux by a killed host (P5a.3's probe). It waits for the child's link at boot.
            dockerEvents: (args, onLine, onEnd) => supervisedStream('docker', args, onLine, onEnd),
            liveStatusLink: supervisedLink,
            userData: home,
            supervisor: processSupervisor,
            settings,
            // Genie Mail G5: the workspaces' default inbox passwords live in the host keychain, for env injection only.
            mailSecrets: {
                get: async (name) => { const read = await keychain.get(name); if (read.kind === 'unavailable') throw new Error(read.reason); return read.kind === 'value' ? read.value : null; },
                set: async (name, value) => (await keychain.set(name, value)).ok,
            },
            // Before Mailpit reads the book, every running process of a workspace getting credentials restarts with them.
            // None open yet: none is running, and each reads the credentials as it starts.
            restartWorkspaceProcesses: async (workspaceIds) => {
                const book = mailProcessBook;
                if (!book) return { ok: true };
                const r = await book.restartRunning(workspaceIds);
                return r.failed.length === 0 ? { ok: true } : { ok: false, reason: r.failed.map((f) => `${f.name}: ${f.reason}`).join('; ') };
            },
            appEnv: (source) => appInboxDoor.envFor(source),
            elevate: (steps) => hostingElevation.run(steps),
            workspaces: () => hostRegistry.workspaceStates(),
            // Safe mode: no site and no stopped engine starts by itself; the held sites go on the banner.
            safeMode: safeNow,
            heldSite: (siteId, name) => safeMode.hold('site', { id: siteId, name }),
            onWorkspacesChange: (listener) => { workspacesListeners.add(listener); return () => { workspacesListeners.delete(listener); }; },
        });
    } catch (error) {
        say(`Genie's hosting could not start in the host: ${error instanceof Error ? error.message : String(error)}`);
    }
    bootStep('hosting', stepAt);
    const hostingStack = hosting;
    hostingNow = hostingStack;
    // THE FRONT DOOR, AS MAIN'S OWN CLIENT WATCHES IT (Tynn #1046, 2g-4d-D1): its port, Genie's CA, the routes and each site's
    // workspace, said on frontdoor.watch when they change: the front door itself, a site, an engine (the routes it serves) or a
    // GApp's route. From this host's start, as the registry is (remote-access-host.ts `frontdoor`).
    const frontDoorWatch = frontDoorWatchFeed({ read: () => frontDoorViewOf(hostingStack), onChange: (listener) => {
        gappRouteListeners.add(listener);
        const offs = [hostingStack?.onFrontDoorChange(listener) ?? (() => {}), hostingStack?.sites.onChange(listener) ?? (() => {}), hostingStack?.engines.onChange(listener) ?? (() => {}), () => { gappRouteListeners.delete(listener); }];
        return () => { for (const off of offs) off(); };
    } });
    // No hosting, no trust record: git in this host checks every folder's config first, as in a workspace not trusted.
    if (!hostingStack) setGitReadPolicy(trustAwarePolicy(() => false));
    /** The verdict as last read, without reading. A workspace not read yet, or a host with no hosting, is not trusted. */
    const hostUntrustedNow = (record: { readonly workspaceId: string }): boolean => {
        if (!hostRegistry.workspace(record.workspaceId)) return false;
        return hostingStack?.trust.view(record.workspaceId)?.trusted !== true;
    };
    const NOT_YET = { ok: false as const, reason: 'Genie’s agents are still starting' };
    const appSites = (workspaceId: string) => hostingStack?.sites.list(workspaceId) ?? [];
    const appProcesses = (which: (p: { readonly workspaceId: string }) => boolean) => (processBookNow?.kept() ?? []).filter((p) => which(p) && processSupervisor.status(p.id)?.state === 'running').map((p) => ({ id: p.id, name: p.name, command: p.command, said: processSupervisor.saidThisRun(p.id) }));
    /**
     * THE VERDICT READ NOW (Tynn #364), for what acts on it at once (a Playwright install): the person's own yes stands as it
     * is; anything else is read again. A folder in no workspace here is as `hostUntrustedNow` has it; with no hosting, none is.
     */
    const hostTrustedNow = async (workspaceId: string): Promise<boolean> => {
        if (!hostRegistry.workspace(workspaceId)) return true;
        return hostingStack ? hostingStack.trust.current(workspaceId) : false;
    };
    /**
     * A WORKSPACE'S VERDICT FOR ITS KEPT PROCESSES AND FLOWS (Tynn #364): `untrusted` once a read says so (the person's
     * Untrust, or what would run and was never trusted) — they are held; `unread` before the first read, unless the person's
     * own yes stands — the launch restore waits for it; `trusted` otherwise. With no hosting nothing is held, as before.
     * `hostUnarmedTrust`: for the Flows Genie brings and their reviews, which no person armed. With no hosting, or in a
     * workspace the registry does not have, none starts (workspace-verdict.ts).
     */
    const { armed: hostTrustState, unarmed: hostUnarmedTrust } = workspaceVerdicts({ trust: hostingStack?.trust ?? null, known: (id) => hostRegistry.workspace(id) !== null });
    /*
     * THE TERMINALS (P3.3e): the `terminals` spawn-host child is this host's own now — its shells (and their scrollback)
     * outlive the window, and an agent's `manageTerminals` works with none. Windows drive them through the service.
     */
    const terminalsClient = new SpawnHostClient({ entry: '', link: { send: (frame) => relay?.send('terminals', frame) }, log: lifecycleLog });
    const terminalHost = new TerminalHost(terminalsClient.ptyPort(), { terminals: (workspaceId) => limitOf(settings.snapshotFor(workspaceId), 'terminals') });
    const terminalsService = new TerminalsService(terminalHost);
    terminalHost.onExit(() => { hostingNow?.processEnded(); });
    /** Trust is given once (Tynn #1190): a workspace trusted in Genie is trusted in the Codex account something starts on there. */
    const trustForLaunch = (account: AccountRecord, cwd: string): void => {
        if (account.provider !== 'codex' || account.configDir === undefined) return;
        try { if (accounts.trustInCodexDir(account.configDir, cwd) === 'left') say(`accounts: ${account.label}: its config.toml was left as it is, so the workspace's trust was not added to it`); } catch (error) { say(`accounts: ${account.label}: the workspace's trust could not be added: ${error instanceof Error ? error.message : String(error)}`); }
    };
    /** Nothing runs in that account's folder but, perhaps, agents (their session host knows): no Take Over, no sign-in. */
    const chatFolderFree = (account: AccountRecord): boolean => account.configDir !== undefined && takeOverHost.openIn(account.configDir) === 0 && !claudeSignIns.busy(account.configDir) && !codexSignIns.busy(account.configDir);
    // TAKE OVER'S ONE OWNER (Tynn #553, P5d.5c): who has a TUI open. This host opens no window; whoever clicked opens its own.
    const takeOverHost = new TakeOverHost({
        accountFor: record => accounts.activeFor(record.provider),
        prepareAccount: (record, cwd) => {
            const account = accounts.activeFor(record.provider);
            // As an agent's start does (Tynn #1190): the conversations are there, or nothing opens; the workspace is a trusted one.
            const refused = accountStartRefusal(account, (dir) => accounts.prepareCodexDir(dir));
            if (refused !== null) return refused;
            settingsFollow.prepare(account);
            trustForLaunch(account, cwd);
            // As its agents' starts do (Tynn #752): no settings there may change who pays.
            const place = paysThrough(account);
            return place !== null ? whoPaysProblem({ label: account.label, place, cwd, configDir: account.configDir ?? null }) : null;
        },
        chatReady: (record) => { const account = accounts.activeFor(record.provider); agentChats.ready(record, account, chatFolderFree(account) && account.configDir !== undefined && host.runningIn(account.configDir) === 0); },
        terminals: terminalHost,
        openWindow: () => {},
        mcp: () => { const e = mcp?.endpoint() ?? null; return e ? { mcpUrl: e.url, token: e.token } : null; },
    });
    /** The window process that carries a protocol connection, asked to open a terminal's window (host-terminal-windows.ts). */
    const terminalWindowPorts: TerminalWindowPorts = {
        ownerOf: (connectionId) => protocolTunnels.bindingOf(connectionId)?.owner ?? null,
        windowOp: (owner, op, args) => (engineRef ? engineRef.windowOp(owner, op, args) : Promise.reject(new Error('Genie is still starting; try again in a moment'))),
        log: (line) => lifecycleLog(line),
    };
    /**
     * TAKE OVER, for every client (Tynn #896): the TUI starts here; this machine's window that asked is asked to open its
     * window on it, and the TUI ends when that window closes. Another machine's gets a ticket (RemoteHost).
     */
    /*
     * THE THROWAWAY SHELL (Tynn #378, #761; #897 2c-4): disposable, on this host's terminal host; this machine's window that
     * asked opens its window (terminal.window) and its closing ends it. Another machine's opens its own with a ticket, and
     * that window closing (or the ticket going unused) ends it too (takeOverEnded).
     */
    const hostScratchTerminals: ScratchTerminals = new ScratchTerminals({
        terminals: terminalHost,
        openWindow: (route, terminalId, context) => { openCallersTerminalWindow(terminalWindowPorts, context, route, { startedHere: true, ended: () => hostScratchTerminals.windowClosed(terminalId) }); },
    });
    const ownTakeOver: Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>> = {
        takeOver: async (args, context) => {
            const started = await takeOverService.open(args[0]);
            if (!started.ok) return started;
            // Its window says when the agent has no Tynn in it; another machine opens its own window on the same route.
            const route = takeOverRouteOf(started.terminalId, started.noTynn);
            openCallersTerminalWindow(terminalWindowPorts, context, route, {
                startedHere: started.started === true,
                ended: () => takeOverService.ended(started.terminalId),
            });
            return { ...started, route };
        },
    };
    /** Where a Take Over's private files go: Genie's own folder, and one outside the profile for a batch file that cannot be given a path with the person's name in it. */
    const takeOverPlaces = [join(runtime, 'claude-launch'), process.platform === 'win32' ? process.env['ProgramData'] ?? 'C:/ProgramData' : process.env['XDG_RUNTIME_DIR'] ?? ''].filter((place) => place !== '');
    void clearTakeOverLeftovers(takeOverPlaces);
    /** The starts that ask Tynn first (Tynn #1277), once there are any. */
    let waitingStarts: AgentStarts | null = null;
    const aboutToStart = (id: string): boolean => waitingStarts?.starting(id) === true;
    const placesTakenFor = (r: AgentRecord): number => placesTaken(hostRegistry.listAgents(), r, (id) => host.probe(id)?.running === true, aboutToStart);
    const takeOverService = new TakeOverService({
        host: takeOverHost,
        find: (id) => hostRegistry.find(id),
        workspacePath: (record) => hostRegistry.workspace(record.workspaceId)?.path ?? null,
        launchFor: (record, caller, ownSettingsOnly) => takeOverLaunch(record, {
            caller,
            ownSettingsOnly,
            configured: providerBinary,
            lookup: realProgramPorts(process.env),
            folder: (agent) => hostRegistry.workspace(agent.workspaceId)?.path,
            tynn: (agent) => agentKeys.takeOver(agent),
            genie: () => mcp?.endpoint()?.url ?? null,
            codexFiles: (agent) => codexConfigFiles(hostRegistry.workspace(agent.workspaceId)?.path ?? '', accounts.activeFor('codex').configDir ?? legacyProviderHomes().codex),
            places: takeOverPlaces,
            restrict: (folder) => restrictPrivateDirectories([folder]),
            log: (line) => lifecycleLog(line),
        }),
        startRefusal: (id) => terminalHost.startRefusal(id),
        // The verdict its agents read, at each click (Tynn #364).
        untrustedNow: (record) => hostUntrustedNow(record),
        // ...and not in an account's folder that is being signed in, as no launch is (Tynn #1183).
        heldNow: (record) => providerHold.words(record.provider) ?? takeOverSignInWords(accounts.activeFor(record.provider), (dir) => claudeSignIns.busy(dir) || codexSignIns.busy(dir)) ?? mcpHold.words(GENIE_MCP),
        projectPlugin: (record, cwd) => takeOverPlugin(record, cwd, accounts.activeFor(record.provider)),
        say: (record, words) => { void host.tell(record.id, words).catch((error: unknown) => lifecycleLog(`a Take Over's notice was not kept: ${error instanceof Error ? error.message : String(error)}`)); },
        folderFree: (record) => folderFree(accounts.activeFor(record.provider)),
        onChange: (view) => engineRef?.takeOverEvent(view),
        opening: (record) => { waitingStarts?.stop(record.id, takenOverFirst); },
    });
    /** This host's own spawn-host children (no window reaches them): their frames, and their "ready". */
    const ownChildren: Record<'supervised' | 'terminals', SpawnHostClient> = { supervised: supervisedClient, terminals: terminalsClient };
    /*
     * THE PROCESS BOOK AND THE SCHEDULER (P3.3c): what the person keeps running is restored and started here, and a
     * scheduled task fires on this host's clock, with no window. Opened at the first window's v1 import (it names Genie 1's
     * database, whose background processes the book takes once) — the host is only ever started by a window until P6.
     */
    const processesService = new ProcessesService();
    const cloneOffersService = new CloneOffersService();
    /*
     * FLOWS (P3.3d): the flows file, the scheduler, the runner and the file trigger — an armed flow fires on this host's
     * clock with no window, its prompts reaching this host's sessions, its commands this host's supervisor, its tool steps
     * this host's tools. Opened at the first window's v1 import, like the process book.
     */
    // A flow of a workspace not trusted now says so in the Flows list (Tynn #364).
    const flowsService = new FlowsService(undefined, { held: (workspaceId) => (hostTrustState(workspaceId) === 'untrusted' ? FLOW_UNTRUSTED_REASON : null) });
    const flowCallers = new FlowCallers((id) => hostRegistry.workspace(id)?.path ?? null);
    const gappCallers = new GAppCallers((id) => hostRegistry.workspace(id)?.path ?? null);
    // The flows as the host's own `flows` tool reads and drives them: the service's list, its actions in place.
    const hostFlows = new FlowsReplica((method, args) => flowsService.call(method, args));
    flowsService.onEvent((event) => hostFlows.apply(event));
    // The book as the host's own `processes` tool reads and drives it: the service's list, its actions in place.
    const hostBook = new ProcessBookReplica((method, args) => processesService.call(method, args));
    processesService.onEvent((dump) => hostBook.rebase(dump));
    // WHAT USES THIS COMPUTER, AND WHO STARTED IT (Tynn #1439): told of every program this host starts, before the first is.
    const openers = new TerminalOpeners(() => terminalHost.list());
    const terminalAsks = new TerminalAsks(terminalHost);
    const workspaceNamed = (id: string): string | null => { const w = hostRegistry.workspace(id); return w ? workspaceNameFor(w.path) : null; };
    const loadReader = loadReaderHere(join(runtime, 'meter'));
    const computerLoad = loadReader === null ? null : new ComputerLoadHost({
        reader: loadReader,
        agent: (id) => { const record = hostRegistry.find(id as AgentId); return record === null ? null : { name: record.name, workspace: workspaceNamed(record.workspaceId) ?? record.workspaceId }; },
        ptyOwners: () => {
            const takenOver = new Map(Object.entries(takeOverHost.live()).map(([agentId, t]) => [t.terminalId, agentId]));
            return ptyOwnersOf({
                terminals: terminalHost.list(), supervised: processSupervisor.list(), kept: hostBook.list(),
                openedBy: (id) => takenOver.get(id) ?? openers.of(id), workspace: workspaceNamed,
            });
        },
        log: lifecycleLog,
        later: (fn, ms) => { const t = setTimeout(fn, ms); t.unref(); return () => { clearTimeout(t); }; },
    });
    computerLoad?.start();
    /** For the code that starts and ends agents and terminals: nothing that goes wrong in counting reaches it. */
    const loadTold = toldAside(computerLoad, lifecycleLog);
    /** What tells the host summary (below) to read again: the relay host's registration, and the Tynn account (Tynn #954, 2g-3a). */
    const summaryPokes = new Set<() => void>();
    const pokeSummary = (): void => { for (const l of [...summaryPokes]) l(); };
    /** The same account a little earlier: read from this computer, and not yet confirmed by Tynn. An agent's own key is found by it. */
    let tynnSaved: TynnAccount | null = null;
    /** All sessions' starts, and Take Overs, wait for Tynn together, whatever they ask it (Tynn #1277, #1356). */
    const startsWait = startWait();
    const tynnOpening = proxyMemory.then((memory) => TynnAccount.open(hostTynnPorts({
        file: join(home, 'credentials', 'tynn.json'),
        host: () => TYNN_HOST,
        secrets: keychain,
        ...(managed ? { machine: true as const } : {}),
        genieVersion: hostGenieVersion,
        proxyRoutes: (url) => memory.routesFor(url),
        log: say,
        schedule: (ms, fn) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
    }), (account) => { tynnSaved = account; }));
    /** This host's Tynn account once open (Tynn #552): a relay connection asks it synchronously whether it is signed in. */
    let tynnAccountNow: TynnAccount | null = null;
    void tynnOpening.then((account) => { tynnAccountNow = account; }, () => {});
    // THE COUNCILS (Tynn #864). A member's proof is its agent here and the person signed in, so each change of either is looked at.
    const councilChanges = new Set<() => void>();
    const councils = new HostCouncils({ home, keychain, registered: (id) => hostRegistry.registered(id), owner: () => councilOwner(tynnAccountNow), log: say,
        // A second check of who the owner is (Tynn #1193), asked in the window the decision came from.
        ownerCheck: ownerCheckHere({ home, ask: (by, question) => elevationBroker.ask(by, question), changed: () => { for (const listener of [...councilChanges]) listener(); }, log: lifecycleLog }),
        // What no council may be told: the workspace's variables, and the .env files of its folders and its sites (Tynn #865).
        env: (workspaceId) => workspaceEnv(shellEnv(workspaceId), [...new Set([hostRegistry.workspace(workspaceId)?.path, ...dotEnvTargets(hostingNow?.sites.list() ?? [], workspaceId)].filter((dir) => dir !== undefined))]),
    });
    /** The councils page (Tynn #867), once what it asks is there; and who hears that something of theirs changed. */
    let councilPageNow: CouncilPage | null = null;
    let deployPageNow: DeployPageHost | undefined;
    const deployChanges = new Set<(workspaceId: string) => void>();
    const accountChanges = new Set<() => void>();
    void tynnOpening.then((account) => { account.onChange(() => { void councils.recheck(); }); void councils.recheck(); }, () => {});
    workspacesListeners.add(() => { void councils.recheck(); });
    // GITHUB'S ACCOUNT (P3.4 cut c): its tokens and the authenticated git are here, and never cross to a window.
    const githubOpening = proxyMemory.then((memory) => {
        const send = hostHttpsFetch({ proxyRoutes: (url) => memory.routesFor(url), log: say, followSameOrigin: 5 });
        return GithubAccount.open({
            file: join(home, 'github.json'),
            secrets: keychain,
            fetch: (url, init) => send(url, { ...init, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(60_000) } as never) as never,
        });
    });
    void githubOpening.then((account) => account.refresh(), (error: unknown) => say(`the GitHub account could not open: ${error instanceof Error ? error.message : String(error)}`));
    /** This host's GitHub account once open: whether GitHub blocks features, for the summary and the Deck's strip (Tynn #959). */
    let githubAccountNow: GithubAccount | null = null;
    void githubOpening.then((account) => { githubAccountNow = account; }, () => {});
    let hostTynn: TynnAccount | null = null;
    void tynnOpening.then((account) => { hostTynn = account; }, (error: unknown) => say(`the Tynn account could not open: ${error instanceof Error ? error.message : String(error)}`));
    /*
     * ISSUEWATCH AND THE LIVE BOARD (the host split, P5c; issue-watch-host.ts): Tynn's pushes are heard HERE, on this host's
     * account, so a GitHub change reaches the linked workspace's agents with no window open, through this host's one wake
     * (host-mail-wake.ts). Local windows read the state and play the sounds; their board views are followed per view.
     * One way to dial Tynn's socket server, with the Origin of the Tynn this account is for (tynn-socket.ts, genie#1478).
     */
    const tynnSocket = (url: string): SocketLike => dialTynnSocket(url, hostTynn?.host() ?? TYNN_HOST);
    const tynnTimer = (fn: () => void, ms: number): (() => void) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); };
    /** A workspace's Tynn project, by its project.json `tynn.projectId`; null = not linked. */
    const tynnProjectOf = (path: string): string | null => {
        let manifest: string | null = null;
        try { manifest = readFileSync(join(path, 'project.json'), 'utf8'); } catch { manifest = null; }
        return tynnProjectIdOf(manifest);
    };
    const workspaceTynnProject = (workspaceId: string): string | null => {
        const workspace = hostRegistry.workspace(workspaceId);
        return workspace ? tynnProjectOf(workspace.path) : null;
    };
    // GITHUB SAYS WHEN AN ALERT IS CLOSED (Tynn #1118), never an agent: read on the GitHub sign-in, once it is
    // open, so the first pass after a start is a real one. Not read = still open.
    const securityAlerts = new SecurityAlertsHost({
        book: securityNotices,
        read: async (path) => (await githubOpening).securityAlert(path),
        projectOf: workspaceTynnProject,
        awake: awakeProjects({ workspaces: () => hostRegistry.listWorkspaces(), manifest: (path) => readFileSync(join(path, 'project.json'), 'utf8') }),
    });
    // A workspace fell asleep, woke, came or went: its alerts go or come back with it (Tynn #1662). The registry is written for much more.
    const awakeIds = (): string => JSON.stringify(hostRegistry.listWorkspaces().map((w) => w.id).sort());
    let alertsFor = awakeIds();
    stores.onEvent((event) => {
        if (event.store !== 'registry') return;
        const now = awakeIds();
        if (now === alertsFor) return;
        alertsFor = now;
        securityAlerts.look();
    });
    const issueWatch = new IssueWatchService({
        onBack: () => { void agentSettingsNow?.look('back'); },
        security: securityAlerts,
        tynn: () => hostTynn,
        socket: tynnSocket,
        schedule: tynnTimer,
        projectFor: workspaceTynnProject,
        delivery: {
            agents: () => hostRegistry.listAgents(),
            defaultAgentOf: (workspaceId) => hostRegistry.defaultAgentOf(workspaceId),
            workspaceFor: (projectId) => {
                for (const w of hostRegistry.listWorkspaces()) if (tynnProjectOf(w.path) === projectId) return { id: w.id, name: workspaceNameFor(w.path) };
                return null;
            },
        },
        log: say,
    });
    const tynnBoard = new TynnBoardHub({
        tynn: () => hostTynn,
        socket: tynnSocket,
        schedule: tynnTimer,
        projectFor: workspaceTynnProject,
        send: (owner, event) => { if (owner === HOST_LOCAL_OWNER) hostTynnWatches.deliver('board', event); },
        log: say,
    });
    const tynnIssues = new TynnBoardHub({
        tynn: () => hostTynn,
        socket: tynnSocket,
        schedule: tynnTimer,
        projectFor: workspaceTynnProject,
        feed: TYNN_ISSUES_FEED,
        send: (owner, event) => { if (owner === HOST_LOCAL_OWNER) hostTynnWatches.deliver('issues', event); },
        log: say,
    });
    // The Features page (row F1) follows its own channel, as the Issues queue does.
    const tynnFeatures = new TynnBoardHub({
        tynn: () => hostTynn,
        socket: tynnSocket,
        schedule: tynnTimer,
        projectFor: workspaceTynnProject,
        feed: TYNN_FEATURES_FEED,
        send: (owner, event) => { if (owner === HOST_LOCAL_OWNER) hostTynnWatches.deliver('features', event); },
        log: say,
    });
    // THE LIVE TYNN TAB, AS GENIE-HOST'S OWN ANSWERS WATCH IT (Tynn #898 step 2d-3b): the three hubs, under its own owner, and
    // no other: no hub says an event over the engine link (Tynn #934 task #1474).
    const hostTynnWatches = hostTynnWatch({ hubs: { board: tynnBoard, issues: tynnIssues, features: tynnFeatures } });
    // Signing in or out of Tynn, or pointing at another one, starts it over with what is set now; and once the account opens.
    void tynnOpening.then((account) => {
        account.onChange(() => { issueWatch.restart(); });
        issueWatch.restart();
    }, () => { issueWatch.start(); });
    // Ask Tynn again whether this host is signed in: the machine woke, or an agent found IssueWatch signed out (Tynn #959).
    const recheckTynn = async (): Promise<void> => { const account = await tynnOpening.catch(() => null); if (account && !account.status().signedIn) await account.recheck(); };
    // THE HOST PREPARES ITS AGENTS (P3.4 cut c), with a window open or not. A start waits for the account: opening has its own deadline.
    // One writer of a workspace's agent config: preparing an agent and syncing hold the same lock.
    const withConfig = configWriter();
    const agentKeys = hostAgentKeys({
        withConfig,
        vaultFile: join(home, 'agent-credentials', 'agents.json'),
        keychain,
        tynn: () => hostTynn ?? tynnSaved,
        starts: startsWait,
        workspaces: () => hostRegistry.listWorkspaces(),
        ready: () => tynnOpening.catch(() => null),
        settled: () => stores.registrySettled(),
        onPrepared: () => { tynnRecovery?.kick(); void agentSettingsNow?.look('bound'); },
        onTakeOverAsked: () => { tynnRecovery?.kick(); void agentSettingsNow?.look('bound'); },
        // Its page, and its row in the workspace's list of agents.
        // ...and the one line that counts all of them (Tynn #1616).
        onKeyState: (id) => { phoneRegistryNow?.touchAgent(id as AgentId); phoneRegistryNow?.touch(); void attachHost.refresh(); },
        // MOUNTING A SHARED AGENT (Tynn #1016): a Tynn agent another of THIS machine's agents registered is never mounted.
        whereabouts: (agent) => hostRegistry.whereabouts(agent),
        readAgainFor: (id) => hostRegistry.readAgainFor(id),
        current: (id) => (phoneRegistryNow ?? hostRegistry).find(id as AgentId),
        onSettled: () => { tynnRecovery?.kick(); },
        // A mount that has no key yet is finished at the sign-in, also after Genie was started again (Tynn #1275).
        unfinished: agentSyncFile(join(home, 'agent-mounts', 'unfinished.json')),
        log: (line) => { say(line); },
        // ...and a mounted one takes the settings Tynn holds for it, written before its first session gets its servers.
        onAdopted: async (agent, settings, kept) => {
            const registry = phoneRegistryNow;
            if (!registry) return;
            // A tool setting is Claude's alone (agent-ops-host setPermissions); one write for all of it.
            const { permissions, ...rest } = settings;
            await registry.applyMountedSettings(agent.id, { ...rest, ...(permissions && agent.provider === 'claude' ? { permissions } : {}) }, kept);
            registry.touch();
            lifecycleLog(`agent mounted from Tynn agent=${agent.id} settings=${Object.keys(settings).join(',') || 'none'} kept=${Object.keys(kept).join(',') || 'none'}`);
        },
    });
    /** The person's press for one agent's new key: on its page, or on the one line for all of them (Tynn #1289, #1616). */
    const renewKey = async (agent: AgentRecord, revokeUnused: boolean) => {
        const answer = await agentKeys.renew(agent, revokeUnused);
        lifecycleLog(`agent tynn key asked for agent=${agent.id}${revokeUnused ? ' revoke-unused' : ''} ${answer.ok ? (answer.made ? 'made' : 'works') : 'refused'}`);
        if (answer.ok) void tynnRecovery?.recover();
        return answer;
    };
    // THE HOST BRINGS TYNN TOOLS BACK, with no window (host-tynn-recovery.ts). Built once the session host exists.
    let tynnRecovery: ReturnType<typeof hostTynnRecovery> | null = null;
    let windowsLinked = 0;
    /** The launcher is asked which builds are installed (Tynn #1075). */
    let readInstalledParts: () => void = () => {};
    /*
     * GENIE'S OWN PROCESSES ARE NOT CREATED ON THIS HOST'S THREAD (Tynn #535): the Genie browser's start held this host 238 ms
     * on the Linux runner, and the updater's is started here too (Windows creates a process synchronously on the calling
     * thread). The supervised spawn-host child creates them, detached, while it is up; between its lives, here, as before.
     */
    const startOwnDetached = (what: string, launch: { readonly file: string; readonly args: readonly string[] }, env: NodeJS.ProcessEnv, logName: string, hide: boolean, here: () => void): void => {
        if (!supervisedLink.up()) { here(); return; }
        const vars = Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => typeof e[1] === 'string'));
        supervisedClient.spawnDetached(launch.file, launch.args, vars, join(home, 'logs', logName), hide).catch((error: unknown) => {
            lifecycleLog(`${what}: its spawn host could not start it (${error instanceof Error ? error.message : String(error)}); starting it here`);
            here();
        });
    };
    // THE LAUNCHER STARTS THE GENIE BROWSER (Tynn #1058 L4): asked on its control wire; started here only with no launcher.
    const launcher = launcherWire(runtime, 'host', build);
    const startBrowserNow = hostBrowserStart({
        launcher: { reachable: () => launcherReachable(launcher), call: (method) => callLauncher(launcher, method) },
        here: (launch) => {
            const here = () => { spawnBrowserProcess(launch, { logsDir: join(home, 'logs'), env: process.env }); };
            startOwnDetached('genie browser', launch, process.env, 'genie-browser.log', false, here);
        },
        log: (line) => { lifecycleLog(line); },
    });
    // Tynn #1103: the Genie browser bar's "Open in your browser" — the same setup as a site row's and the Deck's.
    const openInYourBrowser = hostingStack ? { openInYourBrowser: (host: string) => {
        const ready = () => readySiteForYourBrowser({ hosts: () => hostingStack.sites.list().map((s) => s.host), frontDoor: () => hostingStack.externalFrontDoor, trustCertificate: () => hostingStack.trustCertificate(), syncHosts: () => hostingStack.syncHosts() }, host);
        // The site's row and its panel show it too (Tynn #1285).
        return hostFeatures ? hostFeatures.during(pressOfFeature(openYours(hostingStack.sites.list(), host)), ready) : ready();
    } } : {};
    const browserService: BrowserService = new BrowserService({ ...(capabilities.browser ? {} : { unavailable: NO_BROWSER_HERE }), ...openInYourBrowser, startBrowser: (launch) => { void startBrowserNow(launch); }, startsWithoutLaunch: () => launcherReachable(launcher), remoteDoor: (key) => deviceLinkService.doorTo(key) });
    // WHAT THE GENIE BROWSER NEEDS OF THIS HOST'S FRONT DOOR (Tynn #1046 D2): its port, Genie's CA, the hosts and each site's
    // workspace and label, said by this host from its own hosting, with or without a window, again when the front door
    // changes (frontDoorWatch) or a workspace's name may have (a registry write). A window says only how to start it.
    if (hostingStack) {
        const sayBrowserDoor = (view = frontDoorWatch.now()): void => {
            const workspaceNames = Object.fromEntries(hostRegistry.listWorkspaces().map((w) => [w.id, workspaceNameFor(w.path)]));
            browserService.door(browserDoorOf({ ...view, workspaceNames }));
        };
        frontDoorWatch.subscribe((view) => { sayBrowserDoor(view); });
        stores.onEvent((event) => { if (event.store === 'registry') sayBrowserDoor(); });
        sayBrowserDoor();
    }
    // A keyring unlocked while the Genie browser runs (Tynn story #388): that browser is restarted to use it, and the SCREEN says so.
    const keyringNotices: Array<(text: string | null) => void> = [];
    void keychainOpening.then(({ keyring }) => {
        if (!keyring) return;
        restartBrowserOnUnlock({
            keyring,
            browser: {
                restartForKeyring: () => browserService.restartForKeyring(),
                onDown: (l) => browserService.onEvent((e) => { if (e.kind === 'browserUp' && !e.up) l(); }),
            },
            notice: (text) => { for (const n of keyringNotices) n(text); },
            log: (line) => { say(line); lifecycleLog(line); },
        });
    }, () => {});
    /** What this host supervises, stopped once — by an update's install (in its order) or by the shutdown, whichever is first. */
    let hostedStop: Promise<void> | null = null;
    const stopHostedOnce = (): Promise<void> => {
        hostedStop ??= shutDownHosted({
            supervisor: processSupervisor,
            hosting: hostingStack,
            endChildren: async () => { await relay?.stop(); },
            schedulers: clocks,
            log: (line) => { say(line); lifecycleLog(line); },
        });
        return hostedStop;
    };
    /*
     * THE UPDATER (the host split, P5b; updates-host.ts): its state, its schedule and the install are this host's, window or
     * no window. electron-updater needs Electron's `app`, which this process has not: Genie's own executable in its
     * `--updater` mode makes the library's calls, started here, detached, when one is needed, with this host's environment
     * (the window's, so an AppImage's `APPIMAGE` reaches it). An install is a person's, from a window; never by itself.
     */
    const runningVersion = build.split('+')[0] ?? build;
    /** No flow and no schedule starts work while Genie stops, and what came due runs once after it (Tynn #1535). */
    /** The workspaces on their way to another folder (Tynn #1778), once there is something that moves them; an update waits for these. */
    let movesNow: WorkspaceMoves | null = null;
    const movingNames = (): string[] => (movesNow?.running() ?? []).map((id) => workspaceNamed(id) ?? 'a workspace');
    const movesOver = new MovesOver(movingNames, { possible: () => movesNow?.cancellable() === true, now: () => { for (const id of movesNow?.running() ?? []) void movesNow?.cancel(id); } });
    const updateHold = new UpdateHold({ file: join(runtime, 'update-hold.json'), log: (line) => { say(line); lifecycleLog(line); } });
    /** Nor does mail start a stopped agent. */
    const heldWakes = new HeldWakes();
    updateHold.joinWakes(heldWakes);
    /** What waits for its turn in a lane does not begin while Genie stops; the next host names it (Tynn #1535, #1369). */
    const notStarted = new NotStarted(join(runtime, 'not-started.json'));
    const holdWaiting = (): void => { toolLanes.hold(true); hostFeatures?.hold((what) => { notStarted.waiting(what); }); };
    const releaseWaiting = (): void => { toolLanes.release(); hostFeatures?.release(); };
    const agentShutdown = new AgentShutdownDrain({
        agents: () => hostRegistry.listAgents().map(({ id, name }) => {
            const session = host.probe(id as AgentId);
            return { id, name, running: session?.running === true, inTurn: session?.inTurn === true, ...host.drainFacts(id as AgentId) };
        }),
        // A queued shutdown notice is no longer relevant after restart; it must not become owed work.
        notify: (id, text) => { host.handOff(id as AgentId, text, 'genie', { retold: true }); },
        hold: () => host.holdForShutdown(),
        release: () => { host.releaseAfterShutdown(); updateHold.over(); releaseWaiting(); },
        end: (id, interrupted) => { comesBack.end(id, interrupted); },
        restart: (ended) => { comesBack.restart(ended); },
    });
    // A HOST THE LAUNCHER STARTED (Tynn #1058 L6) gets its updates from the launcher, never from the `--updater` helper,
    // which stays only in the bridge release; `host.update` from a paired owner is the launcher's too.
    const updatesFromLauncher = launcherLink(process.env) !== null;
    const launcherForUpdates = launcherWire(runtime, 'host', build);
    const probeAtStop = orAboutToStart((id) => host.probeAtStop(id), aboutToStart);
    /** Who comes back after a stop, an update's or this host's own (main/shutdown-record.ts). */
    const shutdownRecord = (givenUp?: () => boolean) => (lists: AtQuitLists) => recordShutdown({ agents: () => hostRegistry.listAgents(), probe: probeAtStop, ...lists, ...(givenUp ? { givenUp } : {}) });
    const recordAtStop = (givenUp?: () => boolean) => registryStore.atQuitStep(shutdownRecord(givenUp));
    /** This host's stop, said as it goes (Tynn #1079): the launcher waits as long as it moves, and ends the host only when it stands still. Written whole each time. */
    let stopSays: StopProgress | null = null;
    const stopSaid = (): StopProgress => (stopSays ??= stopProgress(runtime, { pid: process.pid, now: Date.now, write: (file, text) => { const temp = `${file}.${process.pid}.tmp`; writeFileSync(temp, text); renameOverSync(temp, file); } }));
    const processesLeft = (): number => processSupervisor.list().filter((p) => p.state === 'running' || p.state === 'restarting').length;
    /** The kept processes go one by one (122 of them in Tynn #1079): each one fewer is progress. */
    const stopHostedSaid = async (): Promise<void> => {
        stopSaid().step('processes', processesLeft());
        const each = setInterval(() => stopSaid().step('processes', processesLeft()), 250);
        try { await stopHostedOnce(); } finally { clearInterval(each); }
    };
    /** What came back after an update that failed once everything was stopped (Tynn #1146), as it is now. */
    const cameBackNow = (): string | null => {
        const placed = <T,>(list: readonly T[], of: (t: T) => RestoreState | null, name: (t: T) => string) => list.flatMap((t) => { const state = of(t); return state === null ? [] : [{ name: name(t), state }]; });
        // In safe mode its banner lists what is held.
        return backWords(restoreStates.cameBack(), safeNow() ? undefined : {
            sites: placed(hostingStack?.sites.list() ?? [], (s) => siteStateBack(s.state), (s) => s.host),
            processes: placed(hostBook.kept(), (p) => keptState(p, processSupervisor.status(p.id)?.state ?? null), (p) => p.name),
        });
    };
    let cameBackWas: string | null | undefined;
    const cameBackMoved = (): void => { const now = cameBackNow(); if (now === cameBackWas) return; cameBackWas = now; for (const told of whenBack) told(); };
    if (updatesFromLauncher) { processSupervisor.onChange(cameBackMoved); hostingStack?.sites.onChange(cameBackMoved); }
    /** The launcher, when it ended between its yes to an update and this host's end (Tynn #1146): it serves, and starts no host by itself. */
    const startLauncher = (): boolean => {
        const program = launcherProgram({ runtimeDir: runtime, execPath: process.execPath, platform: process.platform, env: process.env, home: userHome(), read: readOrNull, exists: existsSync, alive: pidAlive });
        if (program === null) { lifecycleLog('updater: the launcher is gone, and its program is not here'); return false; }
        lifecycleLog(`updater: the launcher is gone; starting ${program}`);
        const env = launcherEnvFrom(process.env);
        return spawnGenieWindow({ file: program, args: ['serve'] }, env) !== null;
    };
    const updatesService = new UpdatesService({
        // A cloud workstation's image is what is updated, and that is started on tynn.ai (Tynn #1567).
        ...(managed ? { unavailable: UPDATED_ON_TYNN } : capabilities.window ? {} : { unavailable: NO_UPDATES_HERE }),
        ...(updatesFromLauncher ? {
            port: launcherUpdaterPort((method, args) => callLauncher(launcherForUpdates, method, args ?? []), process.pid, { start: startLauncher, calledOff: calledOffFile(runtime, process.pid) }),
            openLauncher: async () => (await callLauncher(launcherForUpdates, 'launcher.openUpdates', [])).ok,
        } : {}),
        host: {
            // The install the updater replaces, never this host's own copy (Tynn #1036 P6-1).
            installDir: hostInstallDir(process.env, process.execPath),
            ownPid: process.pid,
            processes: listProcessesAsync,
            kill: killProcessAsync,
            channel: channelFrom(settings.snapshot().update_channel),
            runningVersion,
            // Which host this is (Tynn #413): an update carrying this very host is client-only, and this host keeps running.
            running: { build, protocol: ENGINE_PROTOCOL, fromCopy: hostRunsFromCopy(process.env, process.execPath) },
            releases: async () => {
                const memory = await proxyMemory;
                const send = hostHttpsFetch({ proxyRoutes: (url) => memory.routesFor(url), log: say });
                const res = await send('https://api.github.com/repos/Renaissance-Analytics/genie/releases?per_page=100', { method: 'GET', headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Genie' }, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10_000) });
                if (!res.ok) throw new Error(`GitHub releases: HTTP ${res.status}`);
                return JSON.parse(await res.text()) as ReleaseLike[];
            },
            // §7.4: every session ends with the upgrade, who comes back recorded on disk first; the next launch restores them once.
            agents: hostDrainAgents({
                agents: () => hostRegistry.listAgents(),
                probe: probeAtStop,
                // A workspace on its way to another folder first (Tynn #1778): it can be cancelled in its dialog, and "proceed now" cuts it off.
                waitForSafe: (reason, progress) => movesOver.wait(() => { progress({ waiting: [], moving: movingNames(), movesCancel: movesOver.canCancel(), deadline: 0 }); }).then((goesOn) => { if (!goesOn) return { interrupted: [], forced: false, timedOut: false }; updateHold.begin(reason); holdWaiting(); return agentShutdown.begin(reason, progress); }).then(async (outcome) => {
                    await comesBack.written();
                    if (outcome.interrupted.length) {
                        const line = `${reason}: stopping mid-turn: ${outcome.interrupted.map((a) => a.name).join(', ')}${outcome.timedOut ? ' (120-second wait expired)' : outcome.forced ? ' (proceed now chosen)' : ' (early acknowledgement)'}`;
                        say(line); lifecycleLog(line);
                    }
                    return outcome;
                }),
                force: (how) => { if (how === 'cancel-moves') return movesOver.cancel(); movesOver.force(); return agentShutdown.force(); },
                release: () => { movesOver.release(); agentShutdown.release(); },
                record: () => recordAtStop(),
                // Before the launcher is asked, and taken back when it refuses (Tynn #1146).
                recordFirst: () => recordOrRefuse((givenUp) => registryStore.recordAtQuit(shutdownRecord(givenUp))),
                // The upgrade stops every agent (Tynn #1085): said once, so the exits that follow are not read as restarts.
                stopAll: async (onLeft) => { lifecycleLog(`agents stop why=upgrade count=${host.count}`); await host.stopAll(onLeft); await host.drained(2_000).catch(() => undefined); },
                onRecordError: (error) => { const line = `update: the agents to start again could not be recorded: ${error instanceof Error ? error.message : String(error)}`; say(line); lifecycleLog(line); },
            }),
            // P5a.3's order: the browser told to end, then sites, the front door and kept processes stopped; containers stay up.
            stopHosted: async () => { browserService.quit(); await (updatesFromLauncher ? stopHostedSaid() : stopHostedOnce()); },
            ...(updatesFromLauncher ? { stopping: (step, left) => stopSaid().step(step, left), } : {}),
        },
        startHelper: (launch) => { startOwnDetached('updater', helperLaunch(launch), updaterHelperEnv(process.env, home), 'genie-updater.log', true, () => { spawnUpdaterProcess(helperLaunch(launch), { logsDir: join(home, 'logs'), env: updaterHelperEnv(process.env, home) }); }); },
        defaultLaunch: updaterDefaultLaunch(process.env, process.execPath),
        windowConnected: () => engineRef?.windowConnected() ?? false,
        exit: () => shutdown('an update is installing'),
        log: (line) => { say(line); lifecycleLog(line); },
        // An update that was not installed, until the person puts it away or it is in (Tynn #1361): the updater's record, and under the
        // launcher its records of the host's update (Tynn #1363) and of the window's (Tynn #1364).
        failed: latestFailed([updateFailedFile(home, runningVersion, say), ...(updatesFromLauncher ? [withWhatCameBack(launcherFailedFile(home, build, say), cameBackNow, (listener) => { whenBack.push(listener); }), launcherClientFailedFile(home, say)] : [])]),
        // The helper went after the drain: why recorded, and Genie started again from the window's launch.
        handOverFailed: (reason, launch) => {
            writeUpdateFailed(home, { at: Date.now(), reason, log: join(home, 'logs', 'genie-host.log'), to: updatesService.dump().version, from: runningVersion });
            spawnGenieWindow(relaunchSpec(launch, process.env), process.env);
        },
    });
    settings.onChange((key, value, workspaceId) => { if (key === 'update_channel' && workspaceId === undefined) updatesService.setChannel(channelFrom(value)); });
    updatesService.onEvent(() => { lastBusy = Date.now(); });
    // WHERE A SLOW ANSWER WAITS (genie-test-windows, job Q0): the window's watchdog, on the host's own loop and on every call
    // a window makes. Its lines go to the shared lifecycle log marked as the host's. No stack profiler here: its own start
    // cost seconds on that machine (stall-profile.ts).
    // What held it for a second or more is read from a second thread, which asks nothing of this one before that (Tynn #1629).
    const holds = watchHolds({ file: join(runtime, 'lifecycle.log') });
    const hostWatchdog = new StallWatchdog({ log: (line) => lifecycleLog(`host ${line}`), routeOf: () => null, onBeat: () => holds.beat() });
    hostWatchdog.start();
    /*
     * THE HANG WATCHDOG (Tynn #386: hang-watchdog.ts). Window main beats here every second; 30 s of silence from a window
     * still connected is a HANG: a record in runtime/crash (the last lifecycle lines, main's stalls, the RSS samples, the
     * running agents with their current turn's last tool name and size, no content), then the frozen window's process is
     * ended (one pid, never a tree: this host and its agents keep running). RSS for both every 60 s in lifecycle.log, and a
     * window that drops with no goodbye and is gone is recorded as LOST.
     */
    let hostForNotes: SessionHost | null = null;
    const hangWatchdog = new HangWatchdog({
        write: (record) => { writeCrashRecord(join(runtime, 'crash'), record); crashState.recorded(record); },
        kill: (pid) => killProcessAsync(pid),
        // The new window after the ended one has let go of its process and sockets (Tynn #400), bounded at 10 s.
        released: (pid) => windowReleased(pid, { alive: pidAlive, sockets: tcpSocketsOwnedByAsync }),
        alive: pidAlive,
        // HOW A LOST WINDOW ENDED (Tynn issue #711): the exit this host saw for a window it started, else the window's own record.
        exitOf: windowExitOf,
        ownExit: (pid, since) => exitRecordOf(join(runtime, 'crash'), pid, since),
        hostRss: () => process.memoryUsage.rss(),
        cpuMs: () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; },
        agents: () => {
            const running = hostForNotes;
            if (running === null) return [];
            return running.startedIds().map((id) => runningAgentNote(hostRegistry.find(id)?.name ?? id, running.rowsFor(id)));
        },
        lifecycle: () => readLifecycleTail(runtime),
        log: lifecycleLog,
        header: () => crashHeader(build.split('+')[0] ?? build, build),
        // AFTER A HANG, A NEW WINDOW (#1623 review): the installed Genie from the window's published launch, as a failed
        // install's relaunch does — the tray lives in the window's process, so Genie is never silently gone. Capped in the
        // watchdog: a 4th hang within 10 minutes is recorded, not reopened. A host with no window (genie-cloud) starts none.
        ...(capabilities.window ? { relaunch: () => { spawnGenieWindow(relaunchSpec(updatesService.launchSpec(), process.env), process.env); } } : {}),
        onHang: (hang) => { crashState.hung({ at: hang.at, hangs: hang.hangs, agents: (hostForNotes?.startedIds() ?? []).map((id) => ({ id, name: hostRegistry.find(id)?.name ?? id })) }); },
    });
    hangWatchdog.start();
    /*
     * THE PLUGINS (ADF A3, Tynn #447): this host's, beside the rest of Genie's state; signed by default, unsigned only
     * under developer mode (the host's own setting). Its MCP server offers and runs their tools with no window; every
     * window reads them through its replica (plugins.event) and asks this host to change them (engine.plugins).
     */
    let marketplaceTransport: ReturnType<typeof hostHttpsFetch> | undefined;
    bootStep('accounts and services', stepAt);
    const marketplacePlugins = await openMarketplacePlugins({
        pluginsDir: join(home, 'plugins'), cacheFile: join(home, 'marketplace-publisher-keys.json'), origin: TYNN_HOST,
        keys: PUBLISHER_KEYS, publisherChecksOff: () => settings.snapshot().publisher_checks_off === true,
        fetch: async (url, init) => {
            const memory = await proxyMemory;
            marketplaceTransport ??= hostHttpsFetch({ proxyRoutes: target => memory.routesFor(target), log: say, maxResponseBytes: MARKETPLACE_PAGE_BYTES });
            return marketplaceTransport(url, init);
        }, log: say,
    });
    const pluginsService = marketplacePlugins.plugins;
    let marketplaceArchiveTransport: ReturnType<typeof hostHttpsFetch> | undefined;
    const marketplaceHost = await MarketplaceHost.open({
        pluginsDir: join(home, 'plugins'), stagingDir: join(home, 'marketplace-staging'), grantsFile: join(home, 'marketplace-grants.json'),
        registry: marketplacePlugins.registry, plugins: pluginsService, origin: TYNN_HOST, log: say,
        fetch: async (url, init) => {
            const memory = await proxyMemory;
            marketplaceArchiveTransport ??= hostHttpsFetch({ proxyRoutes: target => memory.routesFor(target), log: say, streamResponse: true, maxResponseBytes: MARKETPLACE_ARCHIVE_BYTES });
            return marketplaceArchiveTransport(url, init);
        },
    }).catch((error: unknown) => { say(`Marketplace is unavailable: ${error instanceof Error ? error.message : String(error)}`); return undefined; });
    const marketplace = marketplaceHost && marketplaceAtWork(marketplaceHost, (work, run) => (hostFeatures ? hostFeatures.during(work, run) : run()));
    /*
     * THE CATALOG (ADF A4, Tynn #448): Genie's own elements and every ENABLED installed plugin's, revisioned. Built again
     * whenever the plugins change; every window follows it over the engine connection (catalog.snapshot, catalog.changed).
     */
    /*
     * THE GAPP BOOK (GApps v2, V3, Tynn #568): installed apps, their grants and storage, under <home>/gapps. Its installed,
     * turned-on apps are in the catalog beside the plugins'; a change rebuilds it.
     */
    let gappBook: GAppBook | null = null;
    let gappPreviews: GAppPreviews | null = null;
    /** A GApp's consent, on the Deck (Tynn #596): an install's, and a preview's first run (V8). */
    const gappAsk = askOnDeck(approvals, (id) => { const path = hostRegistry.workspace(id)?.path; return path ? basename(path) : id; });
    const catalogService = new CatalogService(() => hostCatalog(pluginsService.plugins(), gappBook ?? undefined));
    pluginsService.onEvent(() => catalogService.rebuild());
    // A package installed, updated, disabled or removed reaches agents now, not at the next restart (ADF A6).
    catalogService.onEvent(() => mcp?.refreshTools());
    // The flow palette's door and the runner here offer what the catalog holds, as it changes (ADF A5).
    setOfferedFlowKinds(catalogFlowKinds(catalogService.snapshot().definitions));
    catalogService.onEvent(() => setOfferedFlowKinds(catalogFlowKinds(catalogService.snapshot().definitions)));
    try {
        gappBook = await GAppBook.open({
            dir: join(home, 'gapps'), keys: PUBLISHER_KEYS, publisherChecksOff: () => settings.snapshot().publisher_checks_off === true,
            catalog: () => hostCatalog(pluginsService.plugins(), gappBook ?? undefined),
            // V9: the marketplace's keys verify an app, and one it withdraws is refused at the app's next check.
            registry: marketplacePlugins.registry,
        });
        gappBook.onChange(() => catalogService.rebuild());
        catalogService.rebuild();
        // GApps v2 V4: installed apps at their own origins, behind the front door.
        // GApps v2 V8: each workspace's own app, run as a preview from its folder.
        gappPreviews = await GAppPreviews.open({
            dir: join(home, 'gapps'), keys: PUBLISHER_KEYS, catalog: () => hostCatalog(pluginsService.plugins(), gappBook ?? undefined),
            workspaces: () => hostRegistry.listWorkspaces().map((w) => ({ id: w.id, name: basename(w.path), path: w.path })),
        });
        gappPreviews.onChange(() => { for (const listener of gappRouteListeners) listener(); });
        const gappBridge = new GAppBridge({
            book: gappBook,
            previews: gappPreviews,
            catalog: (id) => catalogService.snapshot().definitions.find((d) => d.id === id) ?? null,
            run: createGAppToolRunner({ registrations: () => mcp?.registrations() ?? [], callers: gappCallers }),
            onCatalogChange: (listener) => catalogService.onEvent((change) => listener(change.revision)),
        });
        gappServer = new GAppServer({ book: gappBook, previews: gappPreviews, bridge: gappBridge });
        await gappServer.listen(0);
        gappBook.onChange(() => { for (const listener of gappRouteListeners) listener(); });
        for (const listener of gappRouteListeners) listener();
    } catch (error) {
        say(`The GApp book could not open: ${error instanceof Error ? error.message : String(error)}`);
    }
    /*
     * REMOTE ACCESS'S HOST SIDE (Tynn #409, host split P5d.1): the tailnet listener, the remote host, the paired devices,
     * the PIN, the pair prompts, the baton and the lock are HERE, so a paired phone reaches this machine with every window
     * closed. The window's relay host (until P5d.3) bridges each relay connection it admits into this same remote host: one
     * baton, one lock. What this host owns is answered here; the rest by the newest local window, or refused with what to do.
     */
    const remoteListen = remoteListener({
        // Found at each start, never by PATH: a Tailscale installed while Genie runs is not on this process's PATH (Tynn #749).
        tailscale: () => tailscaleCommand(['status', '--json'], 15_000),
        port: REMOTE_PORT,
        attach: attachWebSocketServer,
        // The phone's page (§6.8): the built renderer, beside this host's own bundle, as the window serves it.
        serve: staticServer(join(dirname(fileURLToPath(import.meta.url)), '../renderer'), { hostName: () => hostname(), log: say }),
        // HTTPS on the MagicDNS name (a Tailscale cert, renewed each start), else http inside WireGuard: as the window did.
        cert: async (dnsName) => {
            const dir = join(runtime, 'mobile-tls');
            const certFile = join(dir, 'cert.pem');
            const keyFile = join(dir, 'key.pem');
            try {
                await mkdir(dir, { recursive: true });
                await tailscaleCommand(['cert', '--cert-file', certFile, '--key-file', keyFile, dnsName], 60_000);
                await chmod(keyFile, 0o600).catch(() => {});
                return { cert: await readFileText(certFile, 'utf8'), key: await readFileText(keyFile, 'utf8') };
            } catch (error) {
                say(`remote: no Tailscale cert for ${dnsName}, serving http inside the tailnet: ${error instanceof Error ? error.message : String(error)}`);
                return null;
            }
        },
    });
    // This host's sites, for the browser of a machine connected here: the same answer to a connection the Tynn relay admitted
    // (Tynn #1261) and to one made by address and PIN (direct-sites.ts, Tynn #1078).
    const hostSites: HostSites | null = hostingStack ? {
        dial: (name) => dialFrontDoor(hostingStack.frontDoorPort, name),
        ca: () => hostingStack.browserTrust().caPem,
        refusal: (connection, name) => remoteAccessHost.remote.siteRefusal(connection, name),
        onAccess: (listener) => remoteAccessHost.remote.onSiteAccess(listener),
    } : null;
    const remoteHub = transportHub(hostSites ? withDirectSites(remoteListen.transport, hostSites) : remoteListen.transport);
    remoteHub.add(protocolTunnels);
    // THIS MACHINE'S KEY IS HERE (P3.4), and the relay that signs with it (Tynn #410).
    const workstationService = new WorkstationService({
        store: managed ? managedIdentityStore(managed, TYNN_HOST) : workstationKeyStore(join(home, 'workstation.json'), keychain),
        managed: managed !== null,
        log: (line) => say(line),
        request: async (path, init) => (await tynnOpening).request(path, init),
        host: () => TYNN_HOST,
        hostname,
        machineKey: () => readMachineId({
            platform: process.platform,
            readFile: (path) => readFileText(path, 'utf8'),
            exec: (command, args) => execFileText(command, [...args], { timeoutMs: 10_000 }),
        }).then((id) => (id ? machineKeyOf(id) : null)),
        // Asked with this machine's key before a new sign-in registers it (Tynn #1293): only Tynn's own "removed" is one.
        removedAtTynn: (host, workstationId, authHeader) => relayHostPorts({ tynnHost: host, workstationId, authHeader: () => authHeader, fetch: relayFetch })
            .ticket().then(() => false, (error: unknown) => error instanceof WorkstationRemovedError),
    });
    /*
     * THIS MACHINE ON THE TYNN RELAY, AS A HOST (Tynn #410, host split P5d.3): registered with Tynn, and the
     * link run here, so a client or a share link reaches this machine with every window closed.
     */
    // Its Tynn calls over this host's HTTPS client, adapted in the open (Tynn issue #707: a cast here sent no signal and
    // read a json() the client does not have, so no 61.x host reached the relay).
    const relayFetch = async (url: string, init?: RequestInit): Promise<Response> => {
        const memory = await proxyMemory;
        return relayFetchOver(hostHttpsFetch({ proxyRoutes: (target) => memory.routesFor(target), log: say }))(url, init);
    };
    /** Tynn's word on whether this is a cloud machine, given to the lock (Tynn #1323): set once the remote host is up, below. */
    let applyCloud: () => void = () => {};
    /** The switch; a cloud workstation is reached no other way, so there it is always on. */
    const remoteOn = (): boolean => managed !== null || settings.snapshot().remote_access === true;
    /** Who this workstation is in contact with (Tynn #1555), heard on its own channel; set below, once this machine's identity can be read. */
    let hostContactsNow: HostContacts | null = null;
    /** Mail with their agents (Tynn #1556), told of each change of the contacts; set below. */
    let contactMailNow: ContactMail | null = null;
    /** How many people on this machine's list are not let in yet (Tynn #1117); set once the list can be read, below. */
    let lookWhoIsHeld: (now?: true) => void = () => {};
    /** Said once remote access, this machine's lock and its shared sites stand, below: Tynn may answer before that (Tynn #1732). */
    let letsPeopleIn!: () => void;
    let addAgainNow: AddAgain | null = null;
    const relayHostService: RelayHostService = new RelayHostService({
        ready: new Promise<void>((resolve) => { letsPeopleIn = resolve; }),
        addingAgain: () => addAgainNow?.view() ?? {},
        managed: managed !== null,
        account: () => tynnAccountNow,
        workstation: workstationService,
        enabled: () => remoteOn(),
        // Each read says what Tynn answered, in the lifecycle log (beta.61.1).
        readOwn: async (request) => {
            const own = await readOwnWorkstation(request);
            say(`tynn workstation read: ${own.words}`);
            return own;
        },
        schedule: (ms, fn) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
        start: ({ host, workstationId, fingerprint, onStatus }) => startRelayHost({
            ports: relayHostPorts({ tynnHost: host, workstationId, authHeader: () => workstationService.authHeader(host), fetch: relayFetch }),
            socket: (url) => deviceSocket(url),
            workstationId,
            fingerprint,
            sign: (data) => workstationService.sign(host, data),
            // Only a grant for the Tynn account signed in HERE is the owner's (Tynn #757); read at each admission.
            signedInHere: () => tynnAccountNow?.userId() ?? tynnAccountNow?.savedUserId() ?? null,
            attach: (transport) => remoteHub.add(transport),
            onStatus,
            onRemoved: () => { void relayHostService.removed(workstationId); },
            // Mail of a contact's workstation (Tynn #1556): only by a relationship this one has now.
            knowsContact: (relationship, station) => hostContactsNow?.book.contacts().some((c) => c.id === relationship && c.workstationId === station && c.stands) ?? false,
            log: (message) => say(`tynn relay: ${message}`),
            ...(hostSites ? { site: hostSites } : {}),
        }),
        onChange: () => { featureChanged(); pokeSummary(); remoteReport.check(); void hostContactsNow?.look(); lookWhoIsHeld(); },
        onCloud: () => applyCloud(),
    });
    const inMs = (ms: number, fn: () => void): (() => void) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); };
    const tynnCallsOf = (workstationId: string) => machineTynnCalls({ tynnHost: TYNN_HOST, workstationId, authHeader: () => workstationService.authHeader(TYNN_HOST), fetch: relayFetch, log: say });
    // Its owner's list says why it is not connected (Tynn #1574): Tynn is told whether remote access is on here.
    const remoteReport = new RemoteAccessReport({
        workstationId: () => { const w = relayHostService.status().workstation; return w?.registered ? w.workstationId : null; },
        on: () => remoteOn(), say: (workstationId, on) => tynnCallsOf(workstationId).remoteAccess(on), schedule: inMs,
    });
    // Its owner is told that it was cut off, and whether its agents wait, with no window open to it (Tynn #1650).
    if (managed) {
        const endsReport = new MachineReport({ workstationId: () => managed.workstationId, what: () => safeMode.suddenEnds()!, say: (workstationId, ends) => tynnCallsOf(workstationId).suddenEnds(ends, () => { safeMode.told(ends.order); }), schedule: inMs });
        safeMode.onChange(() => { endsReport.check(); });
        endsReport.check();
    }
    // NOBODY SITS HERE (Tynn #1567): this machine signs in to Tynn by itself, and again whenever that sign-in ends.
    let machineSignIn: MachineSignIn | null = null;
    if (managed) void tynnOpening.then((account) => { machineSignIn = new MachineSignIn({ account, ask: () => tynnCallsOf(managed.workstationId).signIn(), schedule: inMs, log: (line) => { say(line); lifecycleLog(line); } }); machineSignIn.start(); }, () => {});
    /*
     * WHAT THIS HOST RUNS, AS THIS MACHINE'S TRAY AND QUIT READ IT (Tynn #953, 2g-2): its live terminals, armed flows and
     * scheduled tasks, said to main's own client (summary.watch) when any of them changes; and its Tynn
     * account (Tynn #954, 2g-3a), which main's relay windows read. Read after the
     * replicas above took each change (their listeners come first).
     */
    /** This host's keychain once open: whether it can keep secrets, for the summary (Tynn #959, 2g-3b). */
    let keychainNow: HostKeychain | null = null;
    const hostSummary = hostSummaryFeed({
        read: () => hostSummaryOf(terminalHost.list(), hostFlows.list(), hostBook.kept(), { tynnAccountKey: tynnAccountNow ? accountKeyOf(tynnAccountNow.status()) : null, keychainReady: keychainNow?.state() === 'ready', githubBlocked: (githubAccountNow?.view().signal ?? null) !== null },
            // The processes, the services and the sites this host runs (Tynn #1045, 2g-4d-C): its own supervisor's and hosting's lists.
            { processes: processSupervisor.list(), services: hostingStack?.engines.list() ?? [], routes: hostingStack?.routes() ?? [], moves: movingNames() }),
        onChange: (listener) => {
            summaryPokes.add(listener);
            const offs = [terminalHost.onChange(listener), flowsService.onEvent(() => listener()), processesService.onEvent(() => listener()), () => { summaryPokes.delete(listener); },
                // A process's state, a site's (its routes), an engine's (active, and the routes it serves).
                processSupervisor.onChange(() => listener()), hostingStack?.sites.onChange(listener) ?? (() => {}), hostingStack?.engines.onChange(listener) ?? (() => {})];
            return () => { for (const off of offs) off(); };
        },
    });
    // A GApp's route came or went: the routed sites are read again.
    gappRouteListeners.add(pokeSummary);
    void tynnOpening.then((account) => { account.onChange(pokeSummary); pokeSummary(); }, () => {});
    // WHETHER THE KEYCHAIN CAN KEEP SECRETS, AND GITHUB'S BLOCK (Tynn #959, 2g-3b): main's one-time unsealer runs again when the
    // keychain turns ready (legacy-unsealer.ts), and its Deck strip reads GitHub's block from here.
    void keychainOpening.then((opened) => { keychainNow = opened; opened.keychain.onAnswerChange(pokeSummary); opened.keyring?.onChange(pokeSummary); pokeSummary(); }, () => {});
    void githubOpening.then((account) => { account.onChange(pokeSummary); pokeSummary(); }, () => {});
    void tynnOpening.then((account) => {
        account.onChange(() => { void relayHostService.register(); });
        void relayHostService.register();
    }, () => {});
    setInterval(() => { void relayHostService.readOwn(); lookWhoIsHeld(); }, 5 * 60_000).unref();
    /** Who hears that something on the contacts page changed. */
    const contactChanges = new Set<() => void>();
    // The contacts page (Tynn #1555): this machine's own, as Tynn has them.
    const contactsPort = contactsPage({
        ready: () => tynnOpening,
        account: () => { const a = tynnAccountNow; return a ? { host: () => a.host(), signedIn: () => a.status().signedIn === true, tooOld: () => { const now = a.status(); return now.signedIn ? null : now.tooOld?.reason ?? null; }, request: (path, init) => a.request(path, init) } : null; },
        workstation: () => relayHostService.status().workstation,
        machine: () => hostname(),
        contacts: () => hostContactsNow,
        agents: () => hostRegistry.ownAgents(),
        onChange: () => { for (const listener of contactChanges) listener(); },
        log: say,
    });
    void tynnOpening.then((account) => { account.onChange(() => contactsPort.accountChanged()); }, () => {});
    // THE CONTACTS (Tynn #1555), with this machine's own key: read and heard here with no window open and nobody signed in.
    let contactsSend: ReturnType<typeof hostHttpsFetch> | undefined;
    const contactsOpening = HostContacts.open({
        home,
        tynnHost: TYNN_HOST,
        identity: () => workstationService.standing(TYNN_HOST),
        authHeader: () => workstationService.authHeader(TYNN_HOST),
        fetch: async (url, init) => {
            const memory = await proxyMemory;
            contactsSend ??= hostHttpsFetch({ proxyRoutes: (target) => memory.routesFor(target), log: say });
            return contactsSend(url, init);
        },
        tooOld: HOST_TYNN_TOO_OLD,
        socket: (url) => dialTynnSocket(url, TYNN_HOST),
        schedule: tynnTimer,
        onChange: () => { featureChanged(); contactMailNow?.changed(); contactsPort.changed(); },
        onLost: () => { relayHostService.judge(); },
        onAccess: () => { lookWhoIsHeld(true); },
        agents: () => hostRegistry.ownAgents(),
        log: say,
    }).then(async (contacts) => { hostContactsNow = contacts; stores.onEvent((event) => { if (event.store !== 'registry') return; contacts.agentsChanged(); contactMailNow?.agentsChanged(); }); await contacts.look(); return contacts; }).catch((error: unknown) => { say(`the contacts could not open: ${error instanceof Error ? error.message : String(error)}`); return null; });
    /** genie-host's own answers to a phone (Tynn #551): built once its session host is up, below. */
    let phoneApi: AskedHostApi | null = null;
    /** The account book as every client asks it (Tynn #895): set once its parts are composed, below. */
    let accountsPortNow: AccountsPort | null = null;
    const phoneReady = new Set<() => void>();
    /*
     * MAIL BETWEEN THE OWNER'S OWN WORKSTATIONS (P9, Tynn #424; the owner, 2026-11-25: "agents can stay connected even if
     * clients aren't"): this host sends to another of the owner's workstations over a short-lived relay link of its own
     * (its Tynn account mints the grant, Tynn names this machine in it as `src_ws`), and takes mail from them through its
     * RemoteHost, which admits `xstation.*` only from the owner's own workstations. BUILT BEFORE THE REMOTE HOST and handed
     * to it as it is made (the review of #2180, finding 1): the relay host registers long before the sessions are up, and
     * a host that answered "carries no mail" in between had the other workstation settle the message as refused.
     */
    let crossStationPersons: ((station: string) => boolean) | null = null;
    const tynnRequest = (path: string, init: Parameters<NonNullable<typeof tynnAccountNow>['request']>[1] & {}) => {
        if (!tynnAccountNow || tynnAccountNow.status().signedIn !== true) return Promise.reject(new Error('this workstation is signed out of Tynn'));
        return tynnAccountNow.request(path, init);
    };
    const crossStation = new CrossStationHost({
        inbox: own.inbox,
        roster: () => hostRegistry.listAgents(),
        slugs: () => hostRegistry.workspaceSlugs(),
        // The same workspace on another station is the same SHARED one, its Tynn project, never a matching slug.
        sharedIdOf: (workspaceId) => sharedWorkspaceId(workspaceTynnProject(workspaceId)),
        // listAgents leaves out a hibernated workspace's agents already.
        asleep: () => new Set(),
        // Received only when the agent can take it (the owner's rule on #2180): paused by its provider, it waits.
        cannotReceive,
        recipientRefusal: (address) => hostRegistry.mailRefusal(address),
        self: () => { const w = relayHostService.status().workstation; return w?.registered ? w.workstationId : null; },
        stations: async () => {
            const self = (() => { const w = relayHostService.status().workstation; return w?.registered ? w.workstationId : null; })();
            const listed = await connectableWorkstations(tynnRequest, new Set());
            // `mine`: this account registered it (the review of #2180, finding 7): the host dials no other.
            return listed.ok ? listed.workstations.filter((w) => w.id === self || w.mine).map((w) => ({ id: w.id, name: w.name, online: w.online, mine: w.id === self || w.mine })) : null;
        },
        link: async (station) => {
            const pop = PopKeypair.generate();
            const grant = await mintConnectGrant(tynnRequest, station, pop.publicJwk);
            if (!grant.ok) { pop.discard(); throw new Error(grant.reason); }
            const opened = await openRelayMember({ socket: (url) => deviceSocket(url), relayUrl: grant.relayEndpoint, workstationId: station, grant: grant.token, hostPublicKey: grant.hostPublicKey, pop });
            if (!opened.ok) throw new Error(opened.reason);
            return stationLinkOver(opened.transport, { label: hostname(), build });
        },
        mode: () => CROSS_STATION_MAIL,
        // Read through `crossStationPersons`: the device links and the remote host it reads are made after this host.
        personConnected: (station) => crossStationPersons?.(station) ?? false,
        log: (line) => { say(line); lifecycleLog(line); },
    });
    // MAIL FROM A SHARE LINK'S GUEST'S AGENTS (Tynn #1268), received here: made before the remote host, as the one above is.
    // And the other way: agents here writing to a machine a window here visits (guest-mail-visitor.ts).
    const guestMailPorts = {
        inbox: own.inbox,
        roster: () => hostRegistry.listAgents(),
        slugs: () => hostRegistry.workspaceSlugs(),
        asleep: () => new Set<string>(),
        cannotReceive,
        log: (line: string) => { say(line); lifecycleLog(line); },
    };
    const guestMail = new GuestMailHost({ ...guestMailPorts, hostName: hostname() });
    const visitMail = new GuestMailVisitor(guestMailPorts);
    // MAIL WITH THE AGENTS OF OTHER PEOPLE'S WORKSTATIONS (Tynn #1556), both ways, by the relationships Tynn lists: this host's
    // own key asks for the pass, so it goes on with no window open and nobody signed in.
    const contactMail = new ContactMail({
        inbox: own.inbox,
        agent: (id) => hostRegistry.mailStanding(id),
        cannotReceive: guestMailPorts.cannotReceive,
        log: guestMailPorts.log,
        contacts: { known: () => hostContactsNow?.book.known() ?? false, fresh: () => hostContactsNow?.fresh() ?? false, contacts: () => hostContactsNow?.book.contacts() ?? [], refresh: async () => (await hostContactsNow?.book.refresh()) ?? false },
        link: async (contact) => {
            if (!hostContactsNow) throw new Error('the contacts are not open yet');
            const pop = PopKeypair.generate();
            let grant: Awaited<ReturnType<HostContacts['mailGrant']>>;
            try { grant = await hostContactsNow.mailGrant(contact.id, pop.publicJwk); } catch (error) { pop.discard(); throw error; }
            if (grant.workstationId !== contact.workstationId) { pop.discard(); throw new Error('Tynn named another workstation than the contact’s'); }
            const opened = await openRelayMember({ socket: (url) => deviceSocket(url), relayUrl: grant.relayEndpoint, workstationId: grant.workstationId, grant: grant.token, hostPublicKey: grant.hostPublicKey, pop });
            if (!opened.ok) throw new Error(opened.reason);
            // The workstation's own name stays here: they know it by the name it has in Tynn.
            return stationLinkOver(opened.transport, { label: 'contact', build });
        },
        schedule: (ms, fn) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
    });
    contactMailNow = contactMail;
    bootStep('marketplace and gapps', stepAt);
    // THE SETTINGS, AS MAIN'S OWN CLIENT WATCHES THEM (Tynn #998, 2g-4b1): the whole data, then each change, on settings.watch.
    // Said from this host's start, as the registry and the front door are (P6-3, Tynn #1501): it rode on the host's own
    // answers, which hostRemoteApi never carried, so settings.watch answered null and the window's boot read the defaults.
    const settingsWatch = settingsWatchFeed({ data: () => settings.data(), onChange: (listener) => settings.onChange(listener) });
    // Compliance (Tynn #510): each workspace's profile and the content scoped to it. The agents' tool (#512) takes this too.
    // Its one door to a repo (Tynn #511) asks GitHub on the sign-in there is; what git would commit waits on the Deck, for a person.
    const complianceHeld = new ComplianceHeld({ file: join(home, 'compliance-choices.json'), workspaceName: (id) => { const w = hostRegistry.workspace(id); return w && w.asleep !== true ? workspaceNameFor(w.path) : null; } });
    // An agent whose write waited gets one mail by how it ended (Tynn #512), the way the person's answer to its question does.
    const complianceTell = toInbox(own.inbox, (agentId) => hostRegistry.registered(agentId));
    const complianceMail = new HeldMail({ file: join(home, 'compliance-waiting.json'), send: complianceTell, log: say });
    const complianceDoor = new ComplianceFiles({ held: complianceHeld, mail: complianceMail, isPrivate: async (owner, repo) => githubAccountNow?.repoIsPrivate(owner, repo) ?? null });
    const complianceRuns = new ComplianceRuns({ file: join(home, 'compliance-runs.json'), log: say });
    const compliance = new ComplianceHost({ folderOf: (workspaceId) => hostRegistry.workspace(workspaceId)?.path ?? null, files: complianceDoor, flows: () => flowsService.builtins(), runs: complianceRuns,
        // A review a person starts goes to the workspace's default agent, or to its first that can do one on this system.
        agentFor: (workspaceId) => reviewerOf(hostRegistry.defaultAgentOf(workspaceId), hostRegistry.listAgents().filter((a) => a.workspaceId === workspaceId), process.platform) });
    // What the repo does not answer about what applies is asked of the person, as the running agent's question (Tynn #515).
    const complianceAsking = new ComplianceAsking({ compliance, folderOf: (workspaceId) => hostRegistry.workspace(workspaceId)?.path ?? null, attention: own.attention, tell: complianceTell, file: join(home, 'compliance-questions.json'), log: say });
    // Whether this machine is locked (Tynn #1351): kept here, so a device paired by PIN, which Tynn knows nothing of, stays out too.
    const machineLock = await MachineLock.open(home, {
        account: () => { const a = tynnAccountNow; return a ? { host: () => a.host(), signedIn: () => a.status().signedIn === true, who: () => a.userId(), request: (path, init) => a.request(path, init) } : null; },
        reachable: () => remoteOn(),
        cloud: () => managed !== null || relayHostService.cloud(),
        schedule: (ms, fn) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
        log: say,
    });
    const addAgain: AddAgain = new AddAgain({
        // Added again it is another machine to Tynn: whether that one is locked is asked at once.
        add: async () => { const added = await relayHostService.addAgain(); if (added.ok) await machineLock.check(); return added; },
        link: async () => {
            const account = await tynnOpening;
            if (featureKeyring.dump().view) throw new Error('No keyring is answering, so a sign-in could not be kept. Set one up in Settings, under Integrations.');
            return account.startSignIn();
        },
        open: async (url, context) => { await (context ? featureCallers.presentation(context) : null)?.openExternal?.(url); },
        schedule: (ms, fn) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
        changed: () => relayHostService.addingChanged(),
        log: (line) => say(`[tynn] adding this computer again: ${line}`),
    });
    addAgainNow = addAgain;
    // Settings > Network > Who has access (Tynn #1292): this machine's people and share links, as Tynn has them.
    const accessPort = whoHasAccess({
        ready: () => tynnOpening,
        account: () => { const a = tynnAccountNow; return a ? { host: () => a.host(), signedIn: () => a.status().signedIn === true, tooOld: () => { const now = a.status(); return now.signedIn ? null : now.tooOld?.reason ?? null; }, request: (path, init) => a.request(path, init) } : null; },
        workstation: () => relayHostService.status().workstation,
        register: () => relayHostService.register(),
        endSessions: async () => { await relayHostService.call('revalidate', []); },
        removed: (id) => relayHostService.removed(id),
        addAgain: (context) => addAgain.press(context),
        openSignIn: (context) => addAgain.openAgain(context),
        cancelAddAgain: () => addAgain.cancel(),
        addingAgain: () => addAgain.view(),
        locked: (id) => machineLock.lockedHere(id),
        notLetIn: (id, count) => relayHostService.notLetIn(id, count),
        log: say,
    });
    lookWhoIsHeld = heldCount({
        workstationId: () => { const w = relayHostService.status().workstation; return w?.registered ? w.workstationId : null; },
        cloud: () => (managed !== null ? true : relayHostService.cloud()), read: async () => (await accessPort.read()).state === 'read', now: () => Date.now(),
    });
    lookWhoIsHeld();
    const remoteAccessHost = await RemoteAccessHost.open({
        home,
        hostName: hostname(),
        // Mail between the owner's workstations: here from the first call (the review of #2180, finding 1).
        crossStation,
        contactMail,
        guestMail,
        transport: remoteHub,
        build,
        // What a local connection uploads (Tynn #898 step 2d-3b) is staged under this host's runtime, per process.
        createLocalUploads: async () => (await LocalStagingArea.open(home)).createConnection(Date.now),
        // Each window's own snapshot additions, on its connection only (its renderer notice).
        localSnapshot: (connectionId) => protocolTunnels.windowSnapshotOf(connectionId),
        hostErrors: (here) => hostErrors.items(here),
        log: (line) => lifecycleLog(`host ${line}`),
        // THE HOST'S OFFER (Tynn #894), read at each hello: its track and build, the wire's schema and the fixed window's
        // floor, and the catalog's elements as capabilities, so a client sees which elements this host has. `host.update`
        // is the launcher's on a host it started (L6); without one (genie-cloud, a dev run) RemoteHost's own answer stands.
        protocol: () => remoteOffer('host', build, [...catalogCapabilities(catalogService.snapshot().definitions), `${CAP_CROSS_STATION}@1`, `${CAP_ELEVATION_PROMPT}@1`, `${CAP_IDENTITY_PROMPT}@1`, `${CAP_GUEST_MAIL}@1`, `${CAP_HOST_ERRORS}@1`, ...(managed ? [capability(CAP_UPDATED_ON_TYNN, 1)] : [])]),
        ...(managed ? { requestUpdate: async () => ({ started: false, reason: UPDATED_ON_TYNN }) } : updatesFromLauncher ? { requestUpdate: launcherHostUpdate(updatesService, hostname()) } : {}),
        api: hostRemoteApi({
            hostName: hostname(),
            // What this host answers itself, window or not. The phone's set comes here next (Tynn #551).
            own: { 'updates.state': async () => updatesService.dump(), ...ownTakeOver, ...registryAnswers.own,
                // The account chips (Tynn #895): this host's book, for every client, window or not.
                ...accountsOwnAnswers(() => accountsPortNow),
                // The activity history (Tynn #1139): this host's log, for every client, each person's own seen state.
                ...activityLogOwnAnswers(activityPort),
                // The councils (Tynn #867), for every client that may see them.
                ...councilsOwnAnswers(() => councilPageNow),
                // What is pinned for the person (Tynn #1611).
                ...pinsOwnAnswers(() => pins),
                // The model servers a person added (Tynn #1610).
                ...modelServersOwnAnswers(() => modelServers),
                // Who has access to this machine (Tynn #1292), for its own window alone.
                ...accessOwnAnswers(() => accessPort),
                ...contactsOwnAnswers(() => contactsPort),
                // What concerns each workspace (Tynn #510): this host reads its profile, for every client.
                ...complianceOwnAnswers(compliance),
                // Where each workspace runs (Tynn #883), and what the person does there.
                ...deployOwnAnswers(() => deployPageNow, (context) => { const open = featureCallers.presentation(context)?.openExternal; return open ? async (url) => open(pageAtTestClouds(url)) : null; }) },
            // ...and the word to every client that it changed (activity-log, signal only), so each reads it again.
            activityLog,
            accounts: { onChange: (listener) => { accountChanges.add(listener); return () => { accountChanges.delete(listener); }; } },
            contacts: { onChange: (listener) => { contactChanges.add(listener); return () => { contactChanges.delete(listener); }; } },
            councils: { onChange: (listener) => { councilChanges.add(listener); return () => { councilChanges.delete(listener); }; } },
            pins: { onChange: (listener) => pins.onChange(listener) },
            modelServers,
            // ...and that a review of a workspace started, went on or ended (Tynn #520), the same way.
            complianceRuns,
            // ...and that something of a workspace's deployments changed (Tynn #883), the same way.
            deployments: { onChange: (listener) => { deployChanges.add(listener); return () => { deployChanges.delete(listener); }; } },
            // Another machine's Take Over window closed: its TUI ends, or its sign-in is cancelled (Tynn #896).
            takeOverEnded: (terminalId) => { takeOverService.ended(terminalId); logins?.cancel(terminalId); hostScratchTerminals.windowClosed(terminalId); },
            // Every remote method and event, window or not (host-alone-api.ts; Tynn #898: none is sent to a window).
            alone: () => phoneApi,
            // main's window registry, from this host's start (Tynn #1007): before `alone` is built.
            registry: registryAnswers.registry,
            // main's browser, from this host's start (Tynn #1046): its front door.
            frontdoor: frontDoorWatch,
            // main's settings, from this host's start (P6-3): the window's boot reads start minimised and the login item.
            settings: settingsWatch,
            // main's tray, quit and Tynn account, from this host's start (P6-3 follow-up): summary.watch answered null until
            // the answers below were built, and nothing changed it again until something ran or stopped.
            summary: hostSummary,
            // main's notifications, from this host's start (P6-3 follow-up): who is connected and who asks to pair. remote.watch
            // answered null, as settings did. The feed reads this RemoteAccessHost, so it is made the moment `open` returns
            // (below, with no wait between); RemoteHost asks its api only once a connection has said hello, which is after.
            remote: { now: () => remoteWatch.now(), subscribe: (listener) => remoteWatch.subscribe(listener) },
            onAloneReady: listener => { phoneReady.add(listener); return () => { phoneReady.delete(listener); }; },
            workspaceOfAgent: (agentId) => hostRegistry.listAgents().find((a) => a.id === agentId)?.workspaceId ?? null,
            // A workspace share's terminals and folders (Tynn #691): from this host's own terminal host and registry.
            workspaceOfTerminal: terminalWorkspaceOf(terminalHost),
            workspacePaths: workspaceFolders(() => hostRegistry.listWorkspaces()),
            workspaceName: workspaceNamed,
        }),
    });
    // The password prompt's way to a window (Tynn #973), from the moment there can be one.
    promptHost = remoteAccessHost.remote;
    applyCloud = () => { cloudNeverLocks(remoteAccessHost, managed !== null || relayHostService.cloud(), say); machineLock.look(); };
    applyCloud();
    if (managed) remoteAccessHost.remote.setAlwaysOn();
    // Before the tailnet listener starts: a machine locked when Genie closed lets no paired device in, whatever Tynn answers now.
    remoteAccessHost.remote.setLockAsk(() => machineLock.askNow());
    machineLock.onChange((lock) => remoteAccessHost.remote.setMachineLock(lock));
    machineLock.start();
    void tynnOpening.then((account) => {
        account.onChange(() => { void relayHostService.register().then(() => machineLock.start(), () => machineLock.start()); machineLock.look(); });
        account.onChange(() => { if (!account.status().signedIn) remoteAccessHost.remote.forgetLetIn(); });
        machineLock.start();
    }, () => {});
    // What a share link's guest may open, and is shown (Tynn #1261): this host's own registry and front door, nothing else.
    if (hostingStack) remoteAccessHost.remote.setSharedSites({ sites: () => hostingStack.sites.list(), routes: () => hostingStack.routes(), onChange: (listener) => hostingStack.sites.onChange(listener) });
    letsPeopleIn();
    /*
     * WHO IS AT THIS MACHINE, AS MAIN'S OWN CLIENT WATCHES IT (Tynn #997, 2g-4a): who is connected and who asks to, for its
     * desktop notifications, said on remote.watch when it changes (its pin and devices are not in it). hostRemoteApi's
     * `remote` port above reads it.
     */
    const remoteWatch = remoteWatchFeed({ read: () => remoteWatchOf(remoteAccessHost.status()), onChange: (listener) => remoteAccessHost.onChange(listener) });
    // OFF BY DEFAULT (Tynn #820): the listener runs only while `remote_access` is on, applied at boot and on every change.
    let remoteAccessService: RemoteAccessService | null = null;
    const remoteSwitch = remoteAccess({ listener: remoteListen, enabled: () => settings.snapshot().remote_access === true, onChange: () => { if (!remoteOn()) remoteAccessHost.remote.forgetLetIn(); remoteAccessService?.pushStatus(); void relayHostService.apply(); remoteReport.check(); if (settings.snapshot().remote_access === true) machineLock.start(); } });
    remoteAccessService = new RemoteAccessService(remoteAccessHost, {
        switch: { ...remoteSwitch, stop: () => remoteListen.stop() },
        send: (owner, event) => engineRef?.remoteAccessEvent(owner, event),
    });
    settings.onChange((key, _value, workspaceId) => { if (key === 'remote_access' && workspaceId === undefined) void remoteSwitch.apply().catch((error: unknown) => say(`remote: ${error instanceof Error ? error.message : String(error)}`)); });
    // Opening has its own deadline; never mistake a pairing still opening for a signed-out owner.
    const hostTynnBoard = async (): Promise<TynnBoardPorts> => {
        const account = await tynnOpening;
        return { signedIn: () => account.status().signedIn === true, projectFor: workspaceTynnProject, request: (path, init) => account.request(path, init) };
    };
    const readHostTynnPage = async (workspaceId: string, page: unknown, query: unknown) => readTynnPage(await hostTynnBoard(), workspaceId, page, query);
    // ONE cache of each provider's models (core/provider-models.ts): a window's ask and a phone's read the same answer.
    const providerModels = new ProviderModelCache(provider => cliReadings.run(provider, () => realListModels(provider, accounts.activeFor(provider)), readingFolder(accounts.activeFor(provider))), { account: (provider) => accounts.activeFor(provider).id });
    // Tynn #698: each provider CLI MEASURED (the file the agent runs, its version, its own status call), when the host starts:
    // what "installed" and "signed in" read. A CLI that cannot run is said in the log by name.
    // Tynn #477: who each account is, as its provider reports it (never a credential file): at host start, after a login, and
    // whenever a provider's status is measured again.
    // A sign-in per ACCOUNT runs here, in this host; a window only shows its terminal (Tynn #479). Composed once the sessions exist.
    let logins: LoginHost | null = null;
    // SIGN-INS FOR WHOEVER ASKED (Tynn #896): the provider's own login, started here; this machine's window that asked
    // opens it (terminal.window) and its closing cancels the login. Another machine's opens its own with a ticket.
    const signIns = hostSignIns({
        login: (provider, accountId) => logins?.start(provider, accountId) ?? { ok: false, reason: 'Genie’s sign-in is not ready yet; try again in a moment.' },
        providerOf: (agentId) => hostRegistry.find(agentId)?.provider ?? null,
        // CLAUDE SIGNS IN IN THE BROWSER (Tynn #1011): an agent's Log in signs the active account in; a switch naming an account
        // signs that one in and makes it active; a switch naming none is Use another account. No terminal.
        claudeBrowser: (choose, context, switching) => claudeSignInFor(choose, context, switching),
        // CODEX TOO (Tynn #1190); only the main account's own sign-in is still Codex's in a terminal.
        codexBrowser: (choose, context, switching) => codexSignInFor(choose, context, switching),
        cancel: (terminalId) => logins?.cancel(terminalId),
        openWindow: (context, route, closed) => openCallersTerminalWindow(terminalWindowPorts, context, route, { startedHere: false, ended: closed }),
    });
    // Switch offers (Tynn #481): made from the rate-limit board, composed with it below.
    let switchOffersNow: SwitchOfferService | null = null;
    let activeOutNow: ActiveOutService | null = null;
    /** Back to an account once its limit has reset (Tynn #1428), made with it below; and the switch Genie itself makes for it now. */
    let switchBackNow: SwitchBackService | null = null;
    let goingBackTo: string | null = null;
    let checkActiveOutNow: (() => void) | null = null;
    /** The session host, once made (below): what ActiveOutService reads and tells (Tynn #1089). */
    let activeOutHost: SessionHost | null = null;
    let headroomFeedNow: HeadroomFeed | null = null;
    let saveBoardNow: (() => void) | null = null;
    // Settings → Providers → Accounts (Tynn #484): rename, or forget (the signed-in account refused, saying so); a forgotten
    // account's readings leave the board. Only the book changes; no credential is touched.
    // Each Claude account's live state, asked of Claude Code in its own directory (Tynn #1011, prism-acp `describe`/`compare`).
    // One whose usage read ended in signed out is signed out on every card, in every offer and for every switch (Tynn #1325).
    const refusedSignInsFile = join(home, 'refused-sign-ins.json');
    const refusedSignIns = new RefusedSignIns({
        load: () => { try { return JSON.parse(readFileSync(refusedSignInsFile, 'utf8')); } catch { return []; } },
        save: (ids) => { try { writeFileSync(refusedSignInsFile, JSON.stringify(ids)); } catch (error) { say(`[accounts] which sign-ins were refused could not be saved: ${error instanceof Error ? error.message : String(error)}`); } },
        again: (id) => { usageProbes.signedInAgain(id); },
        changed: () => { accountsChangedNow?.(); checkActiveOutNow?.(); },
    });
    /** Claude Code asked who is signed in in a folder, in its turn there (Tynn #1378). */
    const whoSignedIn = new WhoSignedIn({
        ask: (dir) => realDescribeClaude(dir),
        turn: (dir, ask, waitMs) => cliReadings.run('claude', ask, dir, false, waitMs),
        log: (line) => { say(line); lifecycleLog(line); },
    });
    const claudeLive = new ClaudeAccountsLive({
        signedOut: refusedSignIns,
        accounts: () => accounts.list(),
        describe: async (dir) => withPlanDisplay(await whoSignedIn.inTurn(dir), dir, { home: userHome() }),
        defaultDir: () => claudeLaunchConfigDir({}),
        recordIdentity: (id, identity) => accounts.recordIdentity(id, identity),
        // Who is signed in decides which account the active-out rule may switch to (Tynn #1160): it looks again.
        changed: () => { accountsChangedNow?.(); checkActiveOutNow?.(); },
    });
    void claudeLive.refresh();
    // Each Codex account's too (Tynn #1190), asked of Codex in its own folder and once in the main home.
    const codexLive = new CodexAccountsLive({
        signedOut: refusedSignIns,
        accounts: () => accounts.list(),
        describe: (dir) => describeCodex(dir ?? legacyProviderHomes().codex),
        defaultDir: () => legacyProviderHomes().codex,
        recordIdentity: (id, identity) => accounts.recordIdentity(id, identity),
        changed: () => { accountsChangedNow?.(); checkActiveOutNow?.(); },
    });
    void codexLive.refresh();
    /** Who is signed in is read again, for the provider something changed in. */
    const readLive = (provider: string): void => { void (provider === 'codex' ? codexLive : claudeLive).refresh(); };
    /** How an account is paid, and who by (Tynn #1205): asked of its provider again when `fresh`, else at most a minute old. */
    const paymentOf = async (id: string, fresh: boolean) => {
        const lives = accounts.get(id)?.provider === 'codex' ? codexLive : claudeLive;
        const live = fresh ? await lives.nowOf(id) : (await lives.upToDate(60_000, Date.now(), MESSAGE_WAIT_MS))[id];
        const account = accounts.get(id);
        return { payment: accountPayment({ live, plan: account?.identity.plan, method: account?.method }), billedTo: live?.org ?? live?.email ?? account?.identity.email ?? null };
    };
    /** Every known account, and whether somebody is signed in to it, by the last read (Tynn #1160; Codex, issue #860). */
    const accountsToSwitchTo = () => accountsToOffer(accounts.list(), { claude: claudeLive.view(), codex: codexLive.view() });
    /*
     * EACH ACCOUNT'S USAGE, READ WHEN IT IS NEEDED (Tynn #1084). A Claude reading only came from an agent's turn in that account's
     * folder, so an account switched to with no agent on it yet read "Usage unknown" for good. A switch, an account's first use
     * and the Accounts panel ask here; the probe's rules (core/usage-probe.ts) decide whether to read. The read is one tiny turn
     * in that account's folder (main/claude-usage-read.ts); Genie touches no credential. The default home holds one sign-in, so
     * a default-home account is read only while Claude Code says that home is signed in to IT.
     */
    const usageProbes = new UsageProbes({
        turn: (account, read, givesWay) => cliReadings.run(account.provider, read, readingFolder(account), givesWay, givesWay ? Infinity : READING_END_MS),
        inUse: (account) => { const dir = readingFolder(account); return dir !== undefined && (host.worksIn('claude', dir) || takeOverHost.runsIn(account) || cliReadings.works('claude', dir) || (dir !== null && claudeSignIns.busy(dir))); },
        // Claude Code's, unless it is known to be refused already. Codex lets go of a refused one itself, and says so when asked next.
        onceMore: (account) => account.provider === 'claude' && !refusedSignIns.has(account.id),
        log: (line) => { say(line); lifecycleLog(line); },
        read: (account, reading) => account.provider === 'codex' ? readCodexUsage(account.configDir ?? legacyProviderHomes().codex, realCodexCliOptions(), reading?.signal) : readClaudeUsageLogged(account.id, { configDir: claudeLaunchConfigDir(account), cwd: join(home, 'usage-probe'), ...realClaudeCliOptions(), ...(reading ? { signal: reading.signal, gone: (left) => { reading.gone(left); } } : {}) }, (line) => { say(line); lifecycleLog(line); }),
        // Asked of Claude Code afresh (`claude auth status`, credentials withheld), as a Switch asks: the default home holds ONE
        // sign-in, and is read for a default-home account only while it is that account's.
        canRead: (account) => account.provider === 'codex'
            ? usageReadRefusal(account, { accounts: () => accounts.list(), describe: (dir) => describeCodexAccount(dir ?? legacyProviderHomes().codex, realCodexCliOptions()), defaultDir: () => legacyProviderHomes().codex, heard: (dir, status) => codexLive.heard(dir, status) })
            : usageReadRefusal(account, { accounts: () => accounts.list(), describe: (dir) => whoSignedIn.ask(dir), defaultDir: () => claudeLaunchConfigDir({}), heard: async (dir, status) => claudeLive.heard(dir, await withPlanDisplay(status, dir, { home: userHome() })) }),
        // A Claude read is a small turn: on an account paid per use, or not known not to be, only the person asks for it (Tynn #1205).
        costs: async (account) => usageReadCosts(account.provider, (await paymentOf(account.id, true)).payment),
        lastReadingAt: (id) => headroomFeedNow?.readingAt(accounts.get(id)?.provider ?? 'claude', id) ?? null,
        begins: () => refusedSignIns.mark(),
        // Who is signed in is asked again at once too: Claude Code lets go of a sign-in it was refused.
        signedOut: (account, by, since) => { refusedSignIns.ended(account.id, by, since); readLive(account.provider); },
        offer: (account, room) => { offerReadingNow?.(account.provider, room, { accountId: account.id, runId: 'usage-probe', fresh: true }); },
        changed: () => { accountsChangedNow?.(); },
        now: () => Date.now(),
    });
    const readAtRest = (account: AccountRecord): void => { const dir = readingFolder(account); void (dir === undefined ? usageProbes.request(account) : usageProbes.soon(account, () => host.atRestIn('claude', dir))); };
    // EVERY SWITCH TELLS THE AGENTS THEIR NEW ROOM (Tynn #1011, the owner's requirement): the new account's last reading,
    // published at once and put ahead of each running agent's next turn; its limit holds lifted.
    const announceSwitch = (provider: string, accountId: string): void => {
        const account = accounts.get(accountId);
        if (!account) return;
        // Its folder has the person's settings with the switch (Tynn #1187): what the Accounts panel says of it is so by then.
        settingsFollow.prepare(account);
        const reading = headroomFeedNow?.accounts().find((r) => r.provider === provider && r.accountId === accountId);
        host.accountSwitched(provider, { account, headroom: reading?.room ?? null });
        // Its own reading, when it has none of its own in 15 min (Tynn #1084), once the agents have moved (Tynn #1378).
        readAtRest(account);
    };
    // EVERY CLAUDE SIGN-IN IN THE BROWSER (Tynn #1011; the owner: "I should not see any terminals nor do we store login keys"):
    // prism-acp's hidden login(), Anthropic's page opened on the screen of the window that asked; sign out is its logout().
    /**
     * AN ACCOUNT BECOMES THE ACTIVE ONE, here and nowhere else (Tynn #1428): when the one it takes over from has a limit nearly used, Genie
     * goes back to that one after its reset, wherever this was pressed. Only for Genie's own way back are the agents not moved within moments.
     */
    const makeActive = async (provider: AcpProvider, id: string): Promise<void> => {
        const set = async (): Promise<AccountsActResult> => { await accounts.setActive(provider, id); return { ok: true }; };
        if (goingBackTo === id) { await set(); return; }
        activeOutHost?.goesBack(provider, null);
        if (provider === 'claude' && switchBackNow) await switchBackNow.leave(provider, id, set); else await set();
    };
    /** THE API KEYS OF CLAUDE ACCOUNTS (Tynn #1452), in this computer's keychain and nowhere else. */
    const accountKeys = new AccountKeys({ secrets: keychain, backend: secrets.kind, add: (label, keep) => accounts.addKey({ label, keep }), get: (id) => accounts.get(id), changed: () => { accountsChangedNow?.(); keysAnsweredNow?.(); } });
    /** Why the agents may not be moved to a cloud account, or one with an API key, now (Tynn #752): settings where they work that would change who pays. */
    const cloudRefusal = (account: AccountRecord): string | null => {
        const place = paysThrough(account);
        if (place === null) return null;
        const found = whoPaysProblems({ label: account.label, place, configDir: account.configDir ?? null }, host.foldersOf(account.provider));
        return found.length === 0 ? null : found.map(({ workspace, problem }) => `${basename(hostRegistry.workspace(workspace)?.path ?? workspace)}: ${problem}`).join(' ');
    };
    /** What a sign-in does around the provider's own CLI: the same for a Claude account and a Codex one (Tynn #1190). */
    const signInPorts = (own: AcpProvider) => ({
        get: (id) => accounts.get(id),
        activeId: () => accounts.activeFor(own).id,
        setActive: (id) => makeActive(own, id),
        activated: (provider, id) => {
            readingAttribution.signedIn(provider);
            announceSwitch(provider, id);
            host.accountChanged(provider);
            void providerHealth.refresh(provider);
            readLive(provider);
        },
        recordIdentity: (id, identity) => accounts.recordIdentity(id, identity),
        forget: async (id) => {
            const keyed = accounts.get(id)?.method === 'key';
            await accounts.forget(id);
            // Once more now that it is gone: another window may have pressed Replace key meanwhile (Tynn #1452).
            if (keyed) await accountKeys.drop(id);
            await cloudTests.forget(id); headroomFeedNow?.forget(id); refusedSignIns.forget(id); saveBoardNow?.();
        },
        open: async (url, context) => {
            const ui = context ? featureCallers.presentation(context) : null;
            if (!ui?.openExternal) throw new Error('Open Genie on this machine to sign in: the sign-in page opens in this machine\'s browser.');
            await ui.openExternal(url);
        },
        changed: () => { readLive(own); accountsChangedNow?.(); },
        tell: (words, retry, about, card) => { say(`[accounts] ${words}`); engine.callback({ name: 'toolSignal', signal: { kind: 'account-notice', title: 'Accounts', body: words, ...(retry ? { retry } : {}), ...(about !== undefined ? { about } : {}), ...(card ? { card: true } : {}) } }); },
        platform: process.platform,
        payment: paymentOf,
        agents: () => host.runningOf(own),
        // "Sign out and remove" never takes a folder a run is still in (after a switch an agent stays there until its turn ends).
        inUse: (configDir) => host.runningIn(configDir),
        // Those that do nothing there move first: they would stay until they have work.
        moveOut: (configDir) => host.leaveFolder(configDir),
        endTest: (id) => cloudTests.end(id),
        takeOversIn: (configDir) => takeOverHost.openIn(configDir),
        // The folder is free: the launches the sign-in refused start, and a move that waited on it is asked again.
        ended: () => { host.launchUnblocked(); },
        // What its last usage read said ("This account isn't signed in…") is over: asked again at once (Tynn #1181).
        signedIn: (id) => { const account = accounts.get(id); refusedSignIns.signedIn(id); if (account) void usageProbes.request(account, { atOnce: true }); },
        // The account every agent runs on has just been signed in: read again, and its signed-out agents come back.
        signedInActive: claudeSignedInActive({
            attribution: (provider) => { readingAttribution.signedIn(provider); },
            refreshHealth: (provider) => { void providerHealth.refresh(provider); },
            refreshLive: () => { readLive(own); },
            signedOutAgents: (provider, id) => host.signedOutAgents(provider, id),
            restart: (id) => { void trustRestart(id as AgentId, 'signed-in').then((r) => { if (r.ok) host.prompt(id as AgentId, SIGNED_IN_AGAIN, 'genie'); }); },
            resumeLimit: (provider, id) => { host.resumeLimit(provider, id); },
        }),
    } satisfies Partial<ClaudeSignInPorts>);
    /** The AWS, Google and Azure programs Genie installed for such an account (Tynn #752, #1460). Nothing is downloaded before the Toolchain below is up. */
    const cloudDownload = httpFetchOver((url) => downloadFeature(url));
    const cloudPrograms = new CloudPrograms({
        platform: process.platform, arch: process.arch, root: cloudProgramsRoot(home), systemRoot: process.env['SystemRoot'] ?? 'C:/Windows', localAppData: process.env['LOCALAPPDATA'],
        fs: nodePhpVersionsFs(), run: (binary, args, options) => execFileRunner(binary, args, { timeoutMs: options?.timeoutMs ?? 30 * 60_000, ...(options?.env ? { env: options.env } : {}) }),
        fetchBytes: cloudDownload.bytes, fetchText: cloudDownload.text, unzip, signature: readAuthenticode, progress: (step) => { hostFeatures?.busy(step); }, newestCame: (tool) => { hostFeatures?.toolFound(tool); },
    });
    // Nothing of an earlier host still runs, so nothing uses what an update replaced.
    cloudPrograms.sweep();
    /** One small paid turn on such an account, when the person asks. */
    const cloudTests = new CloudTests({
        turn: (run) => cliReadings.run('claude', run, undefined, false, READING_END_MS),
        test: async (account, reading) => {
            const began = Date.now(), read = account.method === 'key' ? await accountKeys.forLaunch(account) : null;
            if (read?.ok === false) return { ...read, onItsRow: (accountKeys.states()[account.id]?.state ?? 'kept') !== 'kept' };
            const result = await testCloudAccount({ label: account.label, place: account.cloud, key: read?.key, configDir: account.configDir ?? null, cwd: join(home, 'usage-probe'), launch: realClaudeCliOptions(), reading });
            if (result.ok) refusedSignIns.turned(account, true);
            if (result.ok || result.refused) accountKeys.turned(account, result.ok, began);
            return result;
        },
        changed: () => { accountsChangedNow?.(); }, now: () => Date.now(),
    });
    const startCloud = cloudProgramStarter((binary) => cloudPrograms.own(binary));
    /** The AWS profile such an account needs, written by Amazon's own program (Tynn #1462). */
    const awsProfiles = new AwsProfiles({ run: startCloud, note: awsProfileNote(join(home, 'aws-profiles-begun.json')) });
    const claudeSignIns = new ClaudeSignIns({
        ...signInPorts('claude'),
        addCloud: (input) => accounts.addCloud(input),
        installProgram: (tool) => installThroughToolchain(hostFeatures, tool),
        programNotHere: (tool) => cloudPrograms.notHere(tool),
        addClaude: (input) => accounts.addClaude(input),
        removeDir: (configDir) => removeAccountDir(configDir, join(home, 'accounts', 'claude')),
        ...inItsFolder(realClaudeLogin(() => realClaudeCliOptions()), {
            clear: (configDir) => cliReadings.clear('claude', configDir),
            turn: (configDir, work) => cliReadings.run('claude', work, configDir, false, FOLDER_WAIT_MS),
            changes: () => { whoSignedIn.forget(); },
        }),
        describe: (configDir) => whoSignedIn.inTurn(configDir, FOLDER_WAIT_MS),
        // An account on somebody's cloud (Tynn #752): asked of, and signed in by, that provider's own program.
        cloudRefusal,
        cloudNotes: (place, label) => switchNotes(host.modelsOf('claude'), place, label),
        cloudState: async (account) => {
            const now = await cloudSignedIn(account.cloud!, account.label, startCloud);
            // Signed in outside Genie meanwhile.
            if (now.state === 'ready') refusedSignIns.turned(account, true);
            return now;
        },
        cloudLogin: (place, label, how) => signInToCloud(place, label, how, startCloud),
        cloudSetUp: (place, names, signal) => awsProfiles.setUp(place, names, signal),
        cloudWorks: (place) => { awsProfiles.worked(place.profile); },
        // One with an API key (Tynn #1452): the keychain is asked, never Claude Code.
        keyState: (account) => accountKeys.state(account),
        dropKey: (id) => accountKeys.drop(id),
        // A Switch asks Claude Code about THAT account, fresh: active at once when signed in, a sign-in only when not. When a reading in
        // that folder does not leave in 3 seconds, what it was told as it began counts (Tynn #1378).
        signedInNow: (account) => refusedSignIns.signedInNow(account.id, () => claudeSignedInNow(account, { accounts: () => accounts.list(), describe: (dir) => whoSignedIn.soon(dir, MESSAGE_WAIT_MS), defaultDir: () => claudeLaunchConfigDir({}) })),
        // Its history is the shared one again before the CLI runs in it (a removal that stopped half-way).
        prepare: (configDir) => { const refusal = signInFolderRefusal(accounts.prepareClaudeDir(configDir)); if (refusal !== null) throw new Error(refusal); },
    });
    // A CODEX ACCOUNT WITH A FOLDER OF ITS OWN (Tynn #1190): the same steps, Codex's own sign-in in that folder. The main
    // account is asked in the main home, so switching back to it needs no sign-in.
    // (`describeCodex` is a function declaration: the first read of the accounts above asks through it.)
    function describeCodex(configDir: string, waitMs = Infinity) { return cliReadings.run('codex', (reading) => describeCodexAccount(configDir, realCodexCliOptions(), reading.signal), undefined, false, waitMs); }
    const codexSignIns = new ClaudeSignIns({
        ...signInPorts('codex'),
        cli: CODEX_SIGN_IN,
        addClaude: ({ label }) => accounts.addCodex(label !== undefined ? { label } : {}),
        removeDir: (configDir) => removeCodexAccountDir(configDir, join(home, 'accounts', 'codex')),
        login: (configDir, options) => signInCodexAccount(configDir, options, realCodexCliOptions()),
        logout: (configDir) => signOutCodexAccount(configDir, realCodexCliOptions()),
        describe: (configDir) => describeCodex(configDir, FOLDER_WAIT_MS),
        signedInNow: (account) => refusedSignIns.signedInNow(account.id, () => claudeSignedInNow(account, { accounts: () => accounts.list(), describe: (dir) => describeCodex(dir ?? legacyProviderHomes().codex, MESSAGE_WAIT_MS), defaultDir: () => legacyProviderHomes().codex })),
        // Stricter than Claude's: with only one of its two links, archiving would take the main account's conversations away.
        prepare: (configDir) => { const prepared = accounts.prepareCodexDir(configDir); if (!prepared.ok) throw new Error(prepared.reason); },
    });
    /** The sign-ins an account's own actions go to. */
    const signInsOf = (id: string): ClaudeSignIns => (accounts.get(id)?.provider === 'codex' ? codexSignIns : claudeSignIns);
    /** A switch by name has nowhere to say yes (Tynn #1205): it is made in the account menu, which asks. */
    const askedInTheMenu = (r: AccountsActResult, account: AccountRecord): AccountsActResult => (!r.ok && r.confirm ? { ok: false, reason: `${account.label} is, or may be, paid per use. Switch to it in the account menu, where Genie says who is billed first.` } : r);
    // The sign-ins that used to open a terminal (Tynn #1011): `choose` undefined from an agent's Log in signs the ACTIVE account
    // in; from a switch it is Use another account. A named one (its email, else its label: a caller with no id; the windows
    // send the id, `accounts.act` switch) is switched to as by id, and words that name more than one account are said so,
    // never resolved to the first (two accounts may share an email).
    const claudeSignInFor = async (choose: string | undefined, context: CallContext | undefined, switching: boolean): Promise<AccountsActResult> => {
        if (choose === undefined) return switching ? claudeSignIns.useAnother('subscription', context) : claudeSignIns.signIn(accounts.activeFor('claude').id, context);
        const named = claudeAccountNamed(accounts.list(), choose);
        if (named === 'several') return { ok: false, reason: `More than one Claude account answers to "${choose}". Switch to the one you mean in the Claude account menu.` };
        if (named === null) return claudeSignIns.useAnother('subscription', context);
        const switched = askedInTheMenu(await claudeSignIns.switchTo(named.id, context), named);
        accountsChangedNow?.();
        return switched;
    };
    /** The same for Codex (Tynn #1190). `null`: the main account's own sign-in, which stays Codex's in a terminal. */
    const codexSignInFor = async (choose: string | undefined, context: CallContext | undefined, switching: boolean): Promise<AccountsActResult | null> => {
        if (choose === undefined) {
            if (switching) return codexSignIns.useAnother('subscription', context);
            const active = accounts.activeFor('codex');
            return active.configDir === undefined ? null : codexSignIns.signIn(active.id, context);
        }
        const named = claudeAccountNamed(accounts.list(), choose, 'codex');
        if (named === 'several') return { ok: false, reason: `More than one Codex account answers to "${choose}". Switch to the one you mean in the Codex account menu.` };
        if (named === null) return codexSignIns.useAnother('subscription', context);
        const switched = askedInTheMenu(await codexSignIns.switchTo(named.id, context), named);
        accountsChangedNow?.();
        return switched;
    };
    /** What is under way, for every window's buttons (Tynn #1285). A read of usage says so on its account. */
    const accountsAtWork = new WorkBook(() => { accountsChangedNow?.(); }, (line) => { say(line); lifecycleLog(line); });
    const accountsAct = (action: AccountsAction, context?: CallContext): Promise<AccountsActResult> => (action.kind === 'read-usage' ? doAccounts(action, context) : accountsAtWork.during(pressOf(action), () => doAccounts(action, context)));
    const doAccounts = async (action: AccountsAction, context?: CallContext): Promise<AccountsActResult> => {
        try {
            if (action.kind === 'rename') await accounts.rename(action.id, action.label);
            else if (action.kind === 'sign-in') return await signInsOf(action.id).signIn(action.id, context);
            else if (action.kind === 'switch') {
                const provider = accounts.get(action.id)?.provider ?? 'claude';
                // Pressed on the line about the way back (Tynn #1428): no agent is cut for it, as when Genie goes by itself.
                if (action.way === 'back' && switchBackNow) { const back = await switchBackNow.back(provider, action.id); accountsChangedNow?.(); return back.ok ? { ok: true } : { ok: false, reason: back.reason ?? 'It was refused.' }; }
                const switched = await signInsOf(action.id).switchTo(action.id, context, { perUse: action.perUse === true });
                accountsChangedNow?.();
                return switched;
            }
            else if (action.kind === 'use-another') return await (action.provider === 'codex' ? codexSignIns : claudeSignIns).useAnother(action.method, context, { label: action.label, activate: action.activate, perUse: action.perUse });
            else if (action.kind === 'add-cloud') return await claudeSignIns.addCloud(action.label, action.place, context, { activate: action.activate, perUse: action.perUse, setUp: action.setUp });
            else if (action.kind === 'set-up-profile') return await claudeSignIns.setUpProfile(action.key, action.setUp, context);
            else if (action.kind === 'install-program') return await claudeSignIns.install(action.key, context);
            else if (action.kind === 'open-sign-in') return await claudeSignIns.openPage(action.id, context);
            else if (action.kind === 'cancel-sign-in') { if (!claudeSignIns.cancel(action.id)) codexSignIns.cancel(action.id); }
            else if (action.kind === 'submit-code') { if (!claudeSignIns.submitCode(action.requestId, action.code)) return { ok: false, reason: 'That sign-in is no longer waiting for a code.' }; }
            else if (action.kind === 'sign-out') return await signInsOf(action.id).signOut(action.id);
            else if (action.kind === 'follow') { await settingsFollow.choose(action.provider, action.mode, action.parts); accountsChangedNow?.(); }
            else if (action.kind === 'plugin-server') { await settingsFollow.pluginServer(action.provider, action.id, action.on); accountsChangedNow?.(); }
            else if (action.kind === 'dismiss-left') { await settingsFollow.dismiss(action.provider, action.key); accountsChangedNow?.(); }
            else if (action.kind === 'set-active') {
                // SWITCH = CHOOSE (Tynn #1011): the account becomes the active one; every agent moves to it within moments (Tynn #1248),
                // on the same thread (SessionHost.accountChanged). Readings from then on are this account's.
                const target = accounts.get(action.id);
                if (!target) throw new Error('Genie does not know that account.');
                // A window that has not heard yet still says Switch for one that is signed out: signed in first (Tynn #1325).
                if (refusedSignIns.has(target.id)) { const switched = await signInsOf(target.id).switchTo(target.id, context, { perUse: action.perUse === true }); accountsChangedNow?.(); return switched; }
                // One paid per use only with the person's yes to who is billed (Tynn #1205).
                const asked = await signInsOf(target.id).perUseAsked(target.id, action.perUse === true);
                if (asked) return asked;
                // A cloud account, or one with an API key, goes by Switch (Tynn #752, #1452), which asks its provider or the keychain and looks at the
                // workspaces' settings first.
                if (withoutSignIn(target)) { const switched = await claudeSignIns.switchTo(target.id, context, { perUse: action.perUse === true }); accountsChangedNow?.(); return switched; }
                await makeActive(target.provider, target.id);
                readingAttribution.signedIn(target.provider);
                announceSwitch(target.provider, target.id);
                host.accountChanged(target.provider);
                void providerHealth.refresh(target.provider);
                readLive(target.provider);
                accountsChangedNow?.();
            }
            else if (action.kind === 'test-account') {
                const account = accounts.get(action.id);
                if (!account) return { ok: false, reason: 'Genie does not know that account.' };
                return account.configDir !== undefined && claudeSignIns.busy(account.configDir) ? { ok: false, reason: `${account.label} is being signed in or removed right now.` } : cloudTests.run(account);
            }
            else if (action.kind === 'check-key') {
                const account = accounts.get(action.id);
                if (account?.method !== 'key') return { ok: false, reason: 'That account does not work with an API key.' };
                // The row says what is wrong; the button says that nothing changed.
                if ((await accountKeys.state(account)).state === 'locked') return { ok: false, reason: 'The keychain still does not answer.' };
            }
            else if (action.kind === 'resume-limit') {
                const account = accounts.get(action.id);
                if (!account) return { ok: false, reason: 'Genie does not know that account.' };
                host.resumeLimit(account.provider, account.id);
                accountsChangedNow?.();
            }
            else if (action.kind === 'read-usage') {
                // Tynn #1084: the panel opening (each account under the 15-min rules), or "Check usage now" (that one, at once).
                // Answered at once: "Reading usage…" and then the result reach the windows as the accounts change.
                if (action.id !== undefined) {
                    const account = accounts.get(action.id);
                    if (!account) throw new Error('Genie does not know that account.');
                    void usageProbes.request(account, action.manual === true ? { manual: true } : {});
                } else {
                    for (const account of accounts.list()) if (account.provider === action.provider) void usageProbes.request(account);
                }
            }
            else if (action.kind === 'move-now') {
                // Tynn #1084: "Restart on <active> now": the person's go for the agents still on another account.
                const refused = host.moveRefused();
                if (refused !== null) return { ok: false, reason: refused };
                const moved = host.moveNow(action.provider, action.agentId as AgentId | undefined, action.fresh === true ? { fresh: true } : {});
                if (moved === 0) return { ok: false, reason: 'No agent is waiting to move to the active account.' };
                accountsChangedNow?.();
            }
            // Its key goes too (Tynn #1452).
            else if (accounts.get(action.id)?.method === 'key') return await claudeSignIns.signOut(action.id);
            else { await accounts.forget(action.id); await cloudTests.forget(action.id); headroomFeedNow?.forget(action.id); usageProbes.forget(action.id); refusedSignIns.forget(action.id); saveBoardNow?.(); }
            return { ok: true };
        } catch (error) {
            return { ok: false, reason: error instanceof Error ? error.message : String(error) };
        }
    };
    const keysKept = process.platform !== 'darwin' && secrets.kind === 'os';
    const { signedInActive: keyReplaced } = signInPorts('claude');
    /** An API key, in its own call (Tynn #1452): for a new account, or in place of the one an account has. */
    const keepKey = async (request: AccountKeyRequest, key: string): Promise<KeepKeyResult> => {
        if (!keysKept) return { ok: false, reason: 'Genie cannot keep an API key on this machine.' };
        if (request.kind === 'add') return accountKeys.add(request.label, key);
        const dir = accounts.get(request.id)?.configDir;
        if (dir !== undefined && claudeSignIns.busy(dir)) return { ok: false, reason: 'That account is being removed.' };
        const kept = await accountKeys.replace(request.id, key);
        if (kept.ok) {
            // What its last test said was about the key before.
            void cloudTests.forget(request.id);
            // The agents that key left signed out come back on the new one.
            if (accounts.activeFor('claude').id === request.id) keyReplaced('claude', request.id);
        }
        return kept;
    };
    // The header's account chips (Tynn #483): the book, each account's readings from the board, and the standing offers.
    // Tynn #1089: the active-out line per provider, beside the Accounts chip (ActiveOutService below sets it).
    const activeOutViews = new Map<string, ActiveOutView>();
    const accountsSnapshot = (): AccountsSnapshot => ({ providers: accountsView(accounts.list(), headroomFeedNow?.accounts() ?? [], Object.fromEntries(ACP_PROVIDERS.map((p) => [p, accounts.activeFor(p).id])), { ...claudeLive.current(20_000), ...codexLive.current(60_000) }, { usage: usageProbes.states(), tests: cloudTests.states(), keys: accountKeys.states(), stillOn: Object.fromEntries(ACP_PROVIDERS.map((p) => [p, host.stillOn(p)])), refused: { now: Date.now(), windows: Object.fromEntries(accounts.list().map((a) => [a.id, activeOutHost?.refusedWindow(a.provider, a.id) ?? null])), checkedAt: Object.fromEntries(accounts.list().map((a) => [a.id, usageProbes.readAt(a.id)])) } }).map((v) => { const out = activeOutViews.get(v.provider) ?? switchBackNow?.view(v.provider, activeOutHost?.following(v.provider)) ?? activeOutNow?.switched(v.provider), follow = settingsFollow.view(v.provider); return { ...v, ...(out ? { activeOut: out } : {}), ...(follow ? { follow } : {}) }; }), offers: switchOffersNow?.offers() ?? [], signIns: [...claudeSignIns.view(), ...codexSignIns.view()], signInFailures: [...claudeSignIns.failures(), ...codexSignIns.failures()], atWork: accountsAtWork.list(), ...(process.platform === 'darwin' ? {} : { clouds: true as const, awsSetUp: true as const }), ...(keysKept ? { keys: true as const } : {}) });
    // ...the same book on the one protocol (Tynn #895), answered here for every client.
    accountsPortNow = { list: () => accountsSnapshot(), act: (action, context) => accountsAct(action, context), dismissOffer: (id) => switchOffersNow?.dismiss(id) ?? false, keepKey };
    // WHOSE READING IT IS ACROSS A SIGN-IN (Tynn #753, core/reading-attribution.ts): while who is signed in is read, a provider's
    // readings are held, then shown under the account found; the first after a sign-in or a new active account keeps no earlier
    // window. A new active account tells the window, which re-reads its account chips.
    const readingAttribution = new ReadingAttribution();
    let offerReadingNow: ((provider: string, room: Headroom, stamp: ReadingStamp) => void) | null = null;
    let accountsChangedNow: (() => void) | null = null;
    // Every API key read once the keychain is open (Tynn #1452), so none is repeated from an old chat, and again when it answers after it did not.
    // Until each is read or known to be gone no old chat is put back; then those that waited are looked at.
    let keysAnsweredNow: (() => void) | null = null;
    const readKeys = (): Promise<void> => accountKeys.look(accounts.list()).then(() => { keysAnsweredNow?.(); });
    const keysLooked = accounts.list().some((a) => a.method === 'key') ? keychainOpening.then(readKeys, readKeys) : Promise.resolve();
    keychain.onAnswerChange((answers) => { if (answers) void readKeys(); });
    // A SIGN-IN DONE OUTSIDE GENIE (Tynn #854, identity-watch.ts): who is signed in is asked again, the provider's own way.
    // Every read of a CLI waits while that CLI may be being replaced (Tynn #1153): on Windows one that runs cannot be.
    const identityWatch = new IdentityWatch({ refresh: (provider) => readIdentity(provider), now: () => Date.now() });
    const accountIdentity = new AccountIdentityReader(accounts, () => realProviderHealthPorts(execFileRunner), say, identityReadHooks({
        attribution: readingAttribution,
        activeId: (provider) => accounts.activeFor(provider).id,
        offer: (provider, room, stamp) => { if (stamp) offerReadingNow?.(provider, room, stamp); },
        changed: () => { accountsChangedNow?.(); },
        read: (provider) => { identityWatch.read(provider); },
    }), (email) => claudePlanDisplay(claudeLaunchConfigDir({}), email, { home: userHome() }));
    const readIdentity = (provider: AcpProvider): Promise<void> => cliReadings.run(provider, () => accountIdentity.refreshProvider(provider), readingFolder({ provider }));
    for (const provider of ACP_PROVIDERS) void readIdentity(provider);
    // The idle backstop (#854): a provider whose identity was not read for five minutes is read again; checked every minute.
    setInterval(() => { identityWatch.tick(); }, 60_000).unref();
    const providerHealth = new ProviderHealthBook(async (provider, own, signal) => {
        if (!isAcpProvider(provider)) throw new Error('Unknown provider account');
        const measure = () => measureProvider(provider, signal);
        const health = own ? await measure() : await cliReadings.run(provider, measure, readingFolder(accounts.activeFor(provider)));
        // Ended because it is asked anew: that says nothing of the CLI.
        signal?.throwIfAborted();
        hostForNotes?.cliMeasured(provider);
        hostForNotes?.cliRuns(provider, cannotRunWords(health));
        void readIdentity(provider);
        return health;
    }, say);
    void providerHealth.refreshAll().then((all) => {
        for (const health of all) if (health?.fault) console.warn(`[provider-health] ${health.provider}: ${health.fault}: ${health.words}`);
    });
    const featureTynn = new TynnAccountService(tynnOpening, { host: TYNN_HOST, recovery: async asked => { await tynnRecovery?.recover(asked); return []; } });
    const featureGithub = new GithubAccountService(githubOpening);
    const featureKeyring = ((service: KeyringService) => { keyringNotices.push((text) => service.setNotice(text)); return service; })(new KeyringService(keychainOpening.then((opened) => opened.keyring, () => null), {
            onReady: () => {
                void tynnOpening.then((account) => account.reload()).catch(() => {});
                void githubOpening.then((account) => account.reload()).catch(() => {});
                void tynnRecovery?.recover({ secretsMoved: true });
            },
        }));
    // OTHER MACHINES: the host dials them, and holds the tokens that open them (P3.4 cut e). One service, the engine
    // link's and genie-host's own owner operations' (Tynn #898 step 2d-3b).
    const deviceLinkService = new DeviceLinkService({
        tokens: deviceTokenStore(join(runtime, 'device-hosts.json'), keychain),
        socket: (url) => deviceSocket(url),
        // To the window connection that owns the channel alone, a frame in pieces (Tynn #941, 2f-2; device-link-protocol.ts).
        send: (owner, event) => { for (const payload of deviceProtocol.events(event)) remoteAccessHost.remote.eventTo(owner, LOCAL_EVENTS.device, payload); },
        log: say,
        /*
         * A CLIENT'S CONNECTION TO ANOTHER TYNN WORKSTATION (Tynn #552, host split P5d.4; audit M-e): the grant is minted
         * here with this host's Tynn account, the proof key made and kept here, the relay member opened and renewed
         * here; the window gets a channel. The browser's door to that workstation's sites is here too.
         */
        relay: {
            // No gate here (Tynn #963): Tynn decides the grant.
            signedIn: () => tynnAccountNow?.status().signedIn === true,
            keypair: () => PopKeypair.generate(),
            mint: (workstationId, jwk) => (tynnAccountNow
                ? mintConnectGrant((path, init) => tynnAccountNow!.request(path, init), workstationId, jwk)
                : Promise.resolve({ ok: false as const, reason: 'sign in to Tynn to connect to a Tynn workstation', signIn: true as const })),
            // Through the one socket this host dials with (device-socket.ts): the machine's roots, no redirects.
            open: (input) => openRelayMember({ socket: (url) => deviceSocket(url), ...input }),
            // The machine's name as Tynn lists it, for the words a refusal is said in (relay-e2e.ts `e2eWords`).
            name: async (workstationId) => {
                if (!tynnAccountNow) return null;
                const listed = await connectableWorkstations((path, init) => tynnAccountNow!.request(path, init), new Set());
                return listed.ok ? listed.workstations.find((w) => w.id === workstationId)?.name ?? null : null;
            },
        },
        browsers: new RemoteBrowsers(siteDoor),
        mail: visitMail,
        onMachines: () => { browserService.machines(deviceLinkService.machines()); },
    });
    crossStationPersons = (station) => deviceLinkService.connectedTo(station) || remoteAccessHost.remote.personFrom(station);
    /*
     * A REMOTE WINDOW'S TRANSPORT TO ANOTHER MACHINE, ON THE ONE PROTOCOL (Tynn #941, 2f-2): the window asks over its own
     * connection, which owns what it opens. Nothing here gates a dial (Tynn #423); Tynn's refusal of a grant is said in Tynn's
     * words; the relay browser is this machine's, opened here on the caller's own channel.
     */
    const deviceProtocol = deviceLinkProtocol({
        link: deviceLinkService,
        openBrowser: (args) => browserService.call('open', args, 'genie-host'),
        remoteRefused: (key, host, reason) => { void browserService.call('remoteRefused', [key, host, reason], 'genie-host').catch((error: unknown) => { say(`browser: why ${key} did not open a site could not be passed on: ${error instanceof Error ? error.message : String(error)}`); }); },
        remoteLeft: (key, removed) => { void browserService.call('remoteLeft', [key, removed], 'genie-host').catch((error: unknown) => { say(`browser: the logins of ${key} could not be ended: ${error instanceof Error ? error.message : String(error)}`); }); },
        remoteVia: (key, port, ca) => { void browserService.call('remoteVia', [key, port, ca], 'genie-host').catch((error: unknown) => { say(`browser: the door to ${key} could not be updated: ${error instanceof Error ? error.message : String(error)}`); }); },
    });
    // THIS HOST'S KEPT PROCESSES AND FLOWS, AND GENIE 1'S DATA WITH THEM, ONCE, AT ITS OWN BOOT (Tynn #1044). They opened
    // only at the first window's Genie 1 import before, so with no window (or on a host with no Genie 1 to find) no kept
    // process was restored and no armed flow fired. Genie 1's database is found here, from the userData the window launched
    // this host with; with none, the process book and the flows open all the same, without it.
    const importFromV1 = async (databasePath: string | null): Promise<void> => {
        v1DatabasePath = databasePath;
        if (v1Done) return;
        v1Done = true;
        // Genie 1's settings carried over once (the store records it), then its memories and mail.
        if (databasePath) {
            await settings.carryOverFromV1(readV1Settings(databasePath)).catch((error: unknown) => say(`v1 settings carry-over failed: ${error instanceof Error ? error.message : String(error)}`));
            importV1Knowledge(own.knowledge, () => readV1Knowledge(databasePath), say);
        }
        await openProcessBook(databasePath);
        await openFlows(databasePath);
        if (databasePath) await importV1Inbox(own.inbox, () => readV1Inbox(databasePath), hostRegistry.listAgents(), Date.now());
    };
    const engine = new SessionEngineServer({
        startSession: (record, cwd, how) => startAgent(record, cwd, how),
        // AN AGENT'S SERVICE VARIABLES ARE THIS HOST'S (Tynn #1044): from its own engines, window or no window. They came from
        // the window before, so an agent started with no window connected got no DB_URL.
        serviceEnvFor: (workspaceId) => hostingStack?.engines.envFor(workspaceId) ?? {},
        features: featureCallers,
        protocol: protocolTunnels,
        adoptWindowEnv: env => adoptFeatureEnvironment(home, env),
        providerModels: (provider, refresh) => providerModels.get(provider, { refresh }),
        switchOffers: { offers: () => switchOffersNow?.offers() ?? [], dismiss: (id) => switchOffersNow?.dismiss(id) ?? false },
        // The header's account chips (Tynn #483): the book, each account's readings from the board, and the standing offers.
        accountsAct: (action) => accountsAct(action),
        accounts: () => accountsSnapshot(),
        refreshAccountIdentity: provider => isAcpProvider(provider) ? readIdentity(provider) : Promise.resolve(),
        token,
        build,
        pid: process.pid,
        timeCall: (method) => hostWatchdog.ipc(method),
        log: say,
        onShutdown: () => void shutdown('a window asked'),
        // What this host runs now, for the launcher's tray and its questions (Tynn #1058 L5).
        activity: () => hostActivityOf({
            running: hostRegistry.listAgents().filter((a) => host.probe(a.id as AgentId)?.running === true),
            summary: hostSummary.now(),
            flows: hostFlows.list(),
            kept: hostBook.kept(),
            browserUp: browserService.up,
            needsYou: needsYouCount(featureDeckItems(), hostRegistry.listAgents().map((a) => ({ id: a.id, afterStop: afterStopOf(a, host.probe(a.id as AgentId), stoppedByPerson.has(a.id)) }))),
            // Where each agent the last host stopped is now (Tynn #1153): the launcher's rollback screen says this, not a guess.
            restored: restoreStates.now(),
            // Whom an update waits for now (Tynn #1535): the launcher's window names those only.
            waitingFor: ((now) => now && { ...now, moving: movesOver.now(), movesCancel: movesOver.canCancel(), stopped: agentShutdown.ended().flatMap((a) => hostRegistry.find(a.id)?.name ?? []) })(agentShutdown.now() ?? (movesOver.now().length > 0 ? { waiting: [], ready: 0 } : null)),
        }),
        heartbeat: hangWatchdog,
        crash: crashState,
        // Every window shows the banner, and may leave it (safe-mode-host.ts).
        safeMode,
        onClients: (n) => {
            lastBusy = Date.now();
            say(`windows connected: ${n}`);
            // A window linking is a good moment to ask Tynn again, for an agent still waiting on it.
            if (n > windowsLinked) tynnRecovery?.nudge();
            // The client may have been updated since, while this host went on.
            if (n > windowsLinked) readInstalledParts();
            windowsLinked = n;
        },
        // A window reaches its own profiles only: `supervised` is this host's supervisor's, and no window sends into it.
        // A window reaches the `processes` child only: `supervised` and `terminals` are this host's own (P3.3b, P3.3e).
        spawn: { send: (profile, frame) => { if (profile === 'processes') relay?.send('processes', frame); }, windowGone: () => relay?.windowGone() },
        terminals: terminalsService,
        appInbox: appInboxDoor,
        processes: processesService,
        cloneOffers: cloneOffersService,
        marketplace,
        ...(gappBook ? { gapps: gappsApi(gappBook, gappAsk, gappPreviews ?? undefined), gappsChanged: (listener) => gappBook!.onChange(listener) } : {}),
        ...(gappBook && gappServer ? { gappSessions: gappSessions(gappBook, gappServer, gappPreviews ? { previews: gappPreviews, ask: gappAsk } : undefined) } : {}),
        browser: browserService,
        updates: updatesService,
        // The host's tools in the launcher's Updates list (Tynn #1058 L7, #716): read and installed by this host's own toolchain.
        toolchain: launcherToolchain(() => hostFeatures),
        remoteAccess: remoteAccessService,
        // THIS MACHINE'S KEY IS HERE (P3.4). The relay is the window's until P5, so it asks this to sign.
        workstation: workstationService,
        takeOver: takeOverService,
        // What the OS said about proxies, from the last window. A new answer may be the cure, so Tynn is asked again if it is out of reach.
        proxy: {
            remember: async (answers) => {
                await (await proxyMemory).remember(answers);
                const account = await tynnOpening.catch(() => null);
                if (account && !account.status().signedIn && account.savedUserId() !== null) await account.recheck();
            },
        },
        agentKeys,
        providerReady: async (provider) => {
            const before = processEnv.get('PATH');
            await savedPath.check(() => locateProviderProgram(provider, realProviderHealthPorts(execFileRunner)), (program) => program === null);
            if (processEnv.get('PATH') === before) return;
            void providerHealth.refresh(provider);
            hostFeatures?.toolFound(PROVIDER_TOOL[provider] ?? provider);
        },
        mcp: {
            setView: (view) => mcp!.setView(view as never),
            sessionServers: (record) => mcp!.sessionServers(record),
            status: () => mcp!.status(),
        },
        tynnPages: { read: readHostTynnPage },
    });
    engineRef = engine;
    // The watch runs on a thread of its own (Tynn #524): a build's thousands of changes never hold this host's loop.
    // THE FILE PANEL, AS GENIE-HOST'S OWN ANSWERS WATCH IT (Tynn #898 step 2d-3b): the same hub, under its own owner; a
    // batch feeds its files host's record of disk changes, as a window's main fed its own.
    const hostFilesWatches = hostFilesWatch({ hub: () => files, workspace: (id) => hostRegistry.workspace(id) ?? null, recordDiskChanges: (id, changes) => phoneFiles.recordDiskChanges(id, changes), log: say });
    files = new FilesWatchHub({ source: workerWatchSource({ log: say }), send: (owner, event) => { if (owner === HOST_LOCAL_OWNER) hostFilesWatches.deliver(event); }, workspaceVisible: (id) => { const w = hostRegistry.workspace(id); return !!w && w.asleep !== true; }, workspacePath: (id) => hostRegistry.workspace(id)?.path ?? null, gitTree: gitTreeStatus, repoStatus, log: say });
    stores.onEvent((event) => { if (event.store === 'registry') files?.visibilityChanged(); });
    const engineHostOptions = engine.hostOptions();
    const sessionRecord = new SessionRecord((line) => { say(line); lifecycleLog(line); });
    // Every action and tool signal, to the activity recorder, whether or not a window is connected (Tynn #1139).
    engine.observeCallbacks((callback) => activityRecorder.engineCallback(callback));
    // GENIE INSTALLS ITS PLAYWRIGHT BROWSERS ITSELF (Tynn #846): the stable set at launch when it has none, a version a
    // project pins when its agents start, a version an agent asks for. One at a time; quiet in the log; a failure is a Deck item.
    const playwrightToolchain = join(home, 'genie2-toolchain');
    let toolchainReady: (toolchain: ReturnType<typeof nativeFeatureToolchain>) => void = () => {};
    const toolchainBuilt = new Promise<ReturnType<typeof nativeFeatureToolchain>>((resolve) => { toolchainReady = resolve; });
    const playwrightInstaller = new PlaywrightInstaller({
        // Through the toolchain every other install goes through (Tynn #1369): the same version asked for in a window is this install.
        install: (version, browsers) => toolLanes.answerNow(NOT_DURING_UPDATE_TOLD, async () => (await toolchainBuilt).playwright!.install(version, browsers, true)),
        held: () => toolLanes.held,
        ready: () => readyOnDisk({ toolchainDir: playwrightToolchain, fs: nodePlaywrightFs() }),
        enabled: () => autoInstallEnabled(process.env[PLAYWRIGHT_AUTO_INSTALL_ENV]),
        // What Genie starts from now on uses the set just installed, without a restart (Tynn #845).
        onInstalled: () => { applyPlaywrightEnv({ env: processEnv, fs: nodeToolchainFs(), dataDir: playwrightToolchain }); },
        now: () => Date.now(),
        log: say,
    });
    // After the host is up, not during it: a download competes with nothing the person is waiting for.
    const playwrightAtLaunch = setTimeout(() => { void playwrightInstaller.ensureAtLaunch(); }, 20_000);
    playwrightAtLaunch.unref();
    // What a removed version left on disk (a crash, a file held) goes now (Tynn #1240), in the background as every removal's files do.
    toolchainTrash.log = (line) => { say(line); lifecycleLog(line); };
    const trashAtLaunch = setTimeout(() => { void toolchainTrash.sweep(join(home, 'genie2-toolchain')).then((found) => { if (found > 0) say(`toolchain: ${found} removed folder${found === 1 ? '' : 's'} from an earlier run deleted in the background`); }); }, 30_000);
    trashAtLaunch.unref();
    // GENIE'S PLAYWRIGHT (Tynn #604): the browsers path is Genie's own environment; the server and a workspace's endpoint are made here, on demand.
    const playwrightHost = new PlaywrightHost({
        toolchainDir: join(home, 'genie2-toolchain'),
        server: {
            supervisor: processSupervisor, workspaceId: 'genie', cwd: home,
            cliDir: (version) => join(home, 'genie2-toolchain', 'playwright', 'cli', version),
            allocatePort: playwrightServerPort,
            mintToken: () => randomBytes(32).toString('base64url'),
            now: () => Date.now(),
            connections: (port) => osConnections(port, process.platform, async (binary, args) => { const r = await execFileRunner(binary, args, { timeoutMs: 10_000 }); return { exitCode: r.exitCode, stdout: r.streams.stdout }; }),
            idleMs: 10 * 60_000, pidAlive: osPidAlive, /* a server that will not exit is ended with all it started, by the process tree rules (never taskkill /T) */ forceEnd: (pid) => endChildTrees([{ pid, exitCode: null, signalCode: null, kill: () => { try { process.kill(pid); return true; } catch { return false; } }, once: () => undefined }], systemProcessTree),
        },
        workspacePath: (id) => hostRegistry.workspace(id)?.path ?? null,
        optIn: (id) => settings.snapshotFor(id).playwright_server !== false,
        fs: nodePhpVersionsFs(),
        platform: process.platform as 'win32' | 'linux' | 'darwin',
        link: (target, path, kind) => { symlinkSync(target, path, kind); },
        installer: { ensure: (version) => (playwrightInstaller.byItself() ? playwrightInstaller.ensure(version) : null), installing: () => playwrightInstaller.installing() },
        // A workspace not yet trusted triggers no install (Tynn #846 review): the verdict as last read, as `sites`/`services` read it.
        trusted: (workspaceId) => !hostUntrustedNow({ workspaceId }),
        // And read now before it installs (Tynn #364): the verdict above can be a slow pass old.
        trustedNow: (workspaceId) => hostTrustedNow(workspaceId),
    });
    const playwrightSweep = setInterval(() => { void playwrightHost.server.sweep().catch(() => {}); }, 60_000);
    playwrightSweep.unref();
    // Every provider's rate limits, kept here whether or not a window is open (core/headroom-board.ts).
    // A reading taken now is a sign-in that works (Tynn #1325), whosever turn or read it came from.
    const headroomFeed = new HeadroomFeed(() => headroomBufferMs(settings.snapshot()), Date.now, (accountId) => { refusedSignIns.signedIn(accountId); });
    headroomFeedNow = headroomFeed;
    // A reading as shown: to this board and to the window's (main's), stamped with whose it is (readingAttribution above).
    const offerReading = (provider: string, room: Headroom, stamp?: ReadingStamp): void => { headroomFeed.offer(provider, room, stamp); engineHostOptions.onHeadroom(provider, room, stamp); };
    offerReadingNow = offerReading;
    // MAIL BETWEEN AGENTS ON THE BOARD (genie#1209, Tynn #766 C2a): this host keeps the inbox, so it says each send and read to
    // every window (Tynn #998, 2g-4b1); main only checks what it is sent.
    own.inbox.onSend((to, message) => { for (const mail of mailSignalsOfSend(to, message)) engine.callback({ name: 'toolSignal', signal: { kind: 'mail', mail } }); });
    own.inbox.onRead((reader, ids) => { for (const mail of mailSignalsOfRead(reader, ids ? [...ids] : null)) engine.callback({ name: 'toolSignal', signal: { kind: 'mail', mail } }); });
    // WHAT AGENTS RUN, EACH CHANGE WITH ITS OWN SOUND ROW (Tynn #766 C2b, core/thing-sounds.ts; here since Tynn #1045, 2g-4d-C): a
    // process exiting (a site's own server is the site's), a site down or up again, a service started, a flow run finished.
    // This host runs them, so it says each to every window, agentless, as it says the mail.
    sayThings({ supervisor: processSupervisor, sites: hostingStack?.sites ?? null, engines: hostingStack?.engines ?? null, flows: hostFlows }, (thing) => { engine.callback({ name: 'toolSignal', signal: { kind: 'thing', thing } }); });
    // This machine's windows by the engine, another machine's by the event (Tynn #1285).
    accountsChangedNow = () => { engine.callback({ name: 'toolSignal', signal: { kind: 'accounts-changed' } }); for (const listener of [...accountChanges]) listener(); };
    // A BATCH OF ISSUEWATCH PLAYS ITS SOUNDS IN THE WINDOWS OPEN NOW (Tynn #806; a tool signal since Tynn #934 task #1474): one
    // per kind, agentless, as the mail and the things are said. With no window nothing plays, and nothing is kept for later.
    sayIssueWatchSounds(issueWatch, (signal) => { engine.callback({ name: 'toolSignal', signal }); });
    // The kept alerts are re-read from GitHub now and every ten minutes, and what time alone changes is said as it comes.
    securityAlerts.start();
    // EACH ACCOUNT'S LAST READINGS SURVIVE A RESTART (Tynn #485): how an idle account's room is known. Read here, written as they change.
    const headroomBoardFile = join(home, 'headroom-board.json');
    headroomFeed.restore(((): unknown => { try { return JSON.parse(readFileSync(headroomBoardFile, 'utf8')); } catch { return []; } })());
    const saveHeadroomBoard = (): void => { try { writeFileSync(headroomBoardFile, JSON.stringify(headroomFeed.snapshot())); } catch (error) { say(`rate limits: could not save the board: ${error instanceof Error ? error.message : String(error)}`); } };
    headroomFeed.subscribe(saveHeadroomBoard);
    saveBoardNow = saveHeadroomBoard;
    // RATE-LIMIT ALERTS (Tynn #748, core/limit-alerts.ts): the person's thresholds are read at each reading; what fired is kept
    // on disk so a restart does not tell a crossing twice. The window plays the sound the alert names and shows the notice.
    const limitAlertsFile = join(home, 'limit-alerts-armed.json');
    // What a fired alert leaves for a window that is not open (Tynn #748): a Deck item, kept on disk until dismissed or its
    // window resets. The sound is only ever the live signal; opening a window later replays nothing.
    const limitNoticesFile = join(home, 'limit-alert-notices.json');
    // A TURN ENDED AS STALLED (Tynn #855): its Deck item, with Stop and Restart; the plan keepalive's watchdog records it.
    const stalledTurns = new StalledTurnBook();
    const limitNotices = new LimitNoticeBook(
        () => { try { return JSON.parse(readFileSync(limitNoticesFile, 'utf8')); } catch { return []; } },
        (notices) => { try { writeFileSync(limitNoticesFile, JSON.stringify(notices)); } catch (error) { say(`rate-limit alerts: could not save the notices: ${error instanceof Error ? error.message : String(error)}`); } },
        // A notice kept without its provider is drawn with the logo of the account its id names (Tynn issue #770).
        (accountId) => accounts.list().find((a) => a.id === accountId)?.provider,
    );
    const limitAlerts = new LimitAlertService({
        load: () => { try { return JSON.parse(readFileSync(limitAlertsFile, 'utf8')); } catch { return {}; } },
        accounts: () => headroomFeed.accounts(),
        alerts: () => parseLimitAlerts(settings.snapshot()[LIMIT_ALERTS_SETTING]),
        save: (state) => { try { writeFileSync(limitAlertsFile, JSON.stringify(state)); } catch (error) { say(`rate-limit alerts: could not save what is armed: ${error instanceof Error ? error.message : String(error)}`); } },
        emit: (signal) => { limitNotices.record(signal); engine.callback({ name: 'toolSignal', signal }); },
    });
    // Checked whenever the feed shows a reading (one inside its buffer reaches nothing), so onHeadroom below stays S5's wiring.
    // SWITCH OFFERS (Tynn #481, core/switch-offer.ts): the ACTIVE account's chosen window near its limit makes one offer per
    // window per reset, suggesting another known account with room. Only offered: a switch is the person's own sign-in.
    // What has been offered and what still stands survive a restart (Tynn #485).
    const switchOffersFile = join(home, 'switch-offers.json');
    const switchOffers = new SwitchOfferService({
        load: () => { try { return JSON.parse(readFileSync(switchOffersFile, 'utf8')); } catch { return undefined; } },
        save: (state) => { try { writeFileSync(switchOffersFile, JSON.stringify(state)); } catch (error) { say(`switch offers: could not save them: ${error instanceof Error ? error.message : String(error)}`); } },
        readings: () => headroomFeed.accounts(),
        known: accountsToSwitchTo,
        active: () => Object.fromEntries(ACP_PROVIDERS.map((p) => [p, accounts.activeFor(p).id])),
        choice: () => settings.snapshot()[SWITCH_OFFER_WINDOWS_SETTING],
    });
    switchOffersNow = switchOffers;
    /*
     * WHEN THE ACTIVE ACCOUNT RUNS OUT (Tynn #1089; core/active-out.ts): an agent held on the spent active account, another
     * with room. The person's setting decides: Ask me (the line where it is held and beside the Accounts chip, one click to
     * switch) or Switch (the normal switch, but never a sign-in, made once per reset, and said once it happened, to the agents
     * it was made for; Tynn #1160). Whether an account has
     * room is `roomOf` alone: its own last reading today; Tynn #1091's turn-free read can feed it later.
     */
    const roomOf = (accountId: string): AccountRoom => accountRoom(headroomFeed.accounts().find((r) => r.accountId === accountId)?.room ?? null, Date.now(), activeOutHost?.refusedUntil('claude', accountId) ?? null);
    let switchedFor: readonly AgentId[] = [];
    /** Whose accounts Genie switches by itself. */
    const SWITCHED_BY_GENIE: readonly string[] = ['claude'];
    const activeOut = new ActiveOutService({
        providers: () => SWITCHED_BY_GENIE,
        known: accountsToSwitchTo,
        activeId: (provider) => accounts.activeFor(provider as (typeof ACP_PROVIDERS)[number]).id,
        room: roomOf,
        choice: () => (settings.snapshot()[ACTIVE_OUT_SETTING] === 'switch' ? 'switch' : 'ask'),
        prefer: (provider) => switchBackNow?.ready(provider) ?? null,
        // The host is made further down: until then no agent runs, so none is held (and `host` is not read before it exists).
        heldOnActive: (provider) => activeOutHost?.heldOnActive(provider) ?? false,
        switchTo: async (id) => {
            switchedFor = activeOutHost?.heldOnActiveIds('claude') ?? [];
            const switched = await claudeSignIns.switchTo(id, undefined, { signIn: false });
            if (!switched.ok) say(`[accounts] when the active account runs out: no switch: ${switched.reason}`);
            // Refused: who is signed in is read again, so an account that is signed out is not chosen next.
            if (!switched.ok) void claudeLive.refresh();
            accountsChangedNow?.();
            return switched;
        },
        tell: (provider, out) => {
            const view = out === null ? null : activeOutView(out, provider);
            // That it switched is news for a while (`switched`), after what there is to say of the way back.
            if (view === null || out?.kind === 'switch') activeOutViews.delete(provider); else activeOutViews.set(provider, view);
            if (out?.kind === 'switch') setTimeout(() => accountsChangedNow?.(), SWITCHED_SAID_MS + 1_000).unref();
            activeOutHost?.setActiveOut(provider, view);
            // It has happened, so nobody is held on the active account any more: the agents it was made for are told.
            if (out?.kind === 'switch' && view !== null) for (const id of switchedFor) activeOutHost?.notice(id, view.words, asNotice(view));
            accountsChangedNow?.();
        },
        // Tynn #807: "no room" asks for the other accounts' usage again, as the Accounts panel opening does; each reading
        // reaches the headroom feed, which checks again (and switches, under Switch).
        readUsage: (_provider, ids) => {
            for (const id of ids) { const account = accounts.get(id); if (account) void usageProbes.request(account); }
        },
    });
    activeOutNow = activeOut;
    /*
     * BACK TO THE ACCOUNT THAT WAS LEFT, once its limit has reset (Tynn #1428, core/switch-back.ts): under Switch by itself, under Ask me
     * with one click on the same lines. Its usage is read once after the reset, and no agent is cut for it. For the providers the way out
     * runs for: Claude. Its own file is this machine's: another machine with the same accounts decides for itself.
     */
    const switchBackFile = join(home, 'switch-back.json');
    const switchBack = new SwitchBackService({
        load: () => { try { return JSON.parse(readFileSync(switchBackFile, 'utf8')); } catch { return []; } },
        save: (entries) => { try { writeFileSync(switchBackFile, JSON.stringify(entries)); } catch (error) { say(`[accounts] the account to go back to could not be saved: ${error instanceof Error ? error.message : String(error)}`); } },
        now: () => Date.now(),
        later: (run, ms) => { const timer = setTimeout(run, ms); timer.unref(); return () => { clearTimeout(timer); }; },
        known: accountsToSwitchTo,
        activeId: (provider) => accounts.activeFor(provider as (typeof ACP_PROVIDERS)[number]).id,
        reading: (id) => { const r = headroomFeed.accounts().find((a) => a.accountId === id); return r ? { room: r.room, at: headroomFeed.readingAt(r.provider, id) } : null; },
        refusedUntil: (id) => activeOutHost?.refusedUntil('claude', id) ?? null,
        choice: () => (settings.snapshot()[ACTIVE_OUT_SETTING] === 'switch' ? 'switch' : 'ask'),
        // An earlier reading, however young, is from before the reset; every other rule of a read stands (one that costs is not made).
        readUsage: (id) => { const account = accounts.get(id); if (account) void usageProbes.request(account, { atOnce: true }); },
        switchBack: async (id, words) => {
            const line = `[accounts] back to ${id}: its limit has reset`;
            goingBackTo = id;
            activeOutHost?.goesBack('claude', { id, words });
            const switched = await claudeSignIns.switchTo(id, undefined, { signIn: false }).catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) })).finally(() => { goingBackTo = null; });
            if (switched.ok) activeOutHost?.saysWentBack('claude', words);
            else { activeOutHost?.goesBack('claude', null); void claudeLive.refresh(); }
            const said = switched.ok ? line : `${line}, but it was refused: ${switched.reason}`;
            say(said); lifecycleLog(said);
            return switched;
        },
        changed: (provider) => { activeOutHost?.setBackOffer(provider, switchBackNow?.chatView(provider) ?? null); accountsChangedNow?.(); },
    });
    switchBackNow = switchBack;
    settings.onChange((key) => { if (key === ACTIVE_OUT_SETTING) { switchBack.check(); checkActiveOut(); } });
    const checkActiveOut = (): void => { switchBack.check(); void activeOut.check().catch((error: unknown) => say(`when the active account runs out: ${error instanceof Error ? error.message : String(error)}`)); };
    checkActiveOutNow = checkActiveOut;
    headroomFeed.subscribe(() => { limitAlerts.check(); switchOffers.check(); checkActiveOut(); });
    bootStep('remote and genie 1 imports', stepAt);
    await lockIdentity;
    const identityLine = lockIdentityLine(fileLockIdentityStatus());
    if (identityLine !== null) lifecycleLog(identityLine);
    bootStep('lock identity', stepAt);
    // THE PLAN KEEPALIVE (Tynn #754): built below, once the host exists; a turn that ends before then has nothing to nudge.
    let planKeepalive: HostPlanKeepalive | null = null;
    // THE DAMAGED ENTRIES OF THE WORKSPACES' .codex/config.toml (Tynn #1246): what Genie switched off, and what Codex reads for an agent.
    const codexOff = await CodexConfigOff.open(agentSyncFile(join(home, 'codex-switched-off', 'entries.json')), lifecycleLog);
    /** Every Codex agent of the workspace reads that file: their pages are read again. */
    const codexFileChanged = (record: AgentRecord): void => { for (const agent of hostRegistry.listAgents()) if (agent.provider === 'codex' && agent.workspaceId === record.workspaceId) phoneRegistryNow?.touchAgent(agent.id); };
    const codexPlaceOf = (record: AgentRecord): CodexPlace | null => {
        const workspace = hostRegistry.workspace(record.workspaceId)?.path;
        if (workspace === undefined) return null;
        const codexHome = accounts.activeFor('codex').configDir ?? legacyProviderHomes().codex;
        return { workspaceId: record.workspaceId, workspace, files: codexConfigFiles(workspace, codexHome), home: codexHome, over: codexManagedFile(codexHome) };
    };
    // A SESSION WITHOUT ITS GENIE OR TYNN SERVER (genie#1202) is recovered HERE (Tynn #896, 2b-3), window or no window: a
    // line in its chat, the graceful restart on the same conversation, spaced, given up on in words. The servers it saw are
    // kept on its record (Tynn #628). A server that says "too many requests" is waited for, and no turn is cut for it (Tynn #1483).
    const later = (run: () => void, ms: number): (() => void) => { const timer = setTimeout(run, ms); timer.unref?.(); return () => clearTimeout(timer); };
    const toolServerWaits = new ServerWaits({
        post: async (url, headers, body, signal) => {
            const memory = await proxyMemory;
            return hostHttpsFetch({ proxyRoutes: (target) => memory.routesFor(target), log: say, maxResponseBytes: 65_536 })(url, { method: 'POST', headers: { ...headers }, body, credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
        },
        now: () => Date.now(), later, random: Math.random, log: say,
    });
    const mcpRecovery = hostMcpRecovery({
        notice: (id, text, names, times) => { host.notice(id as AgentId, text, { chat: true, tools: { state: 'missing', names }, ...(times ? { times, whole: true } : {}) }); },
        back: (id, names, told) => { host.notice(id as AgentId, toolsBackWords(names), { level: told ? 'info' : 'debug', chat: true, tools: { state: 'back', names } }); },
        restart: (id) => trustRestart(id as AgentId, 'mcp-recovery'),
        noteSeen: (id, names) => { void phoneRegistryNow?.noteMcpSeen(id as AgentId, names).catch(() => undefined); },
        now: () => Date.now(), later, waits: toolServerWaits,
        // Genie's own is on this computer, and is not asked.
        serverOf: (id, name) => { const server = host.toolServerOf(id as AgentId, name); return server?.url.startsWith('https://') ? server : null; },
        inTurn: (id) => host.inTurn(id as AgentId), runOf: (id) => host.runOf(id as AgentId), between: (id, afterMs) => host.whenBetween(id as AgentId, afterMs),
    });
    // Who stays after a switch that did not take (Tynn #1248): one card, however many.
    const accountStays = new AccountStaysNotices((): readonly FailedMove[] => host.failedMoves());
    // What is kept beside the agents' chats, and the limit a person may set (Tynn #1526).
    const kept: KeptFiles = await KeptFiles.open({
        file: join(home, 'kept-files.json'),
        store: () => accounts.chatPlaces('claude').store,
        homes: claudeHomes,
        agents: () => hostRegistry.everyAgent(),
        workspaceName: (id) => workspaceNamed(id) ?? '',
        isOpen: (id) => host.isOpen(id as AgentId) || takeOverHost.probe(id as AgentId) !== null,
        held: (id) => host.helpersLeft(id as AgentId),
        retention: () => claudeRetentionFiles(claudeHomes()),
        version: async () => (providerHealth.latest('claude') ?? await providerHealth.refresh('claude'))?.version ?? null,
        running: async () => claudeProcesses(await listProcessesAsync()),
        changed: () => { featureChanged(); },
        log: (line) => { say(line); lifecycleLog(line); },
    });
    let diskNoticeSince = 0;
    const diskNotices = () => { const due = kept.notice(); if (due === null) { diskNoticeSince = 0; return []; } diskNoticeSince ||= Date.now(); return [diskDeckItem({ ...due, machine: hostname(), at: diskNoticeSince })]; };
    const host = new SessionHost({
        ...pluginGuardOption(runtime),
        // The active account: the same lookup doctor mode's loaded agent gets (session-accounts.ts, Tynn #1142).
        ...sessionAccountsOf(accounts),
        // Nothing launches in a folder a sign-in is running in (prism-acp: one process per folder; Tynn #1011).
        launchBlocked: (account) => (account.configDir !== undefined && (claudeSignIns.busy(account.configDir) || codexSignIns.busy(account.configDir)) ? 'That account is signing in; it starts once the sign-in is over.' : null),
        // Nor beside a reading of its account's usage (Tynn #1378), which is asked to leave.
        launchWaits: (account, ms) => { const dir = readingFolder(account); return dir === undefined ? null : cliReadings.wait('claude', dir, ms); },
        folderFree,
        // Nor on a CLI this start may be replacing (Tynn #1153): held, and shown as progress (Tynn #1159).
        // Nor without Genie's own MCP (Tynn #1230).
        launchHeld: (provider) => providerHold.words(provider) ?? mcpHold.words(GENIE_MCP),
        chatReady: (record, account, free) => { agentChats.ready(record, account, free && chatFolderFree(account)); },
        chatHomes: (provider) => chatHomesOf(provider, accounts.list(), legacyProviderHomes()),
        prepareAccount: (account) => { settingsFollow.prepare(account); },
        agentHomes,
        accountReady: (account) => accountStartRefusal(account, (dir) => accounts.prepareCodexDir(dir)),
        trustedLaunch: (account, cwd) => { trustForLaunch(account, cwd); },
        // An account's first use (Tynn #1084): its usage is read when it has none of its own, and the panel's "still on" count moves.
        onAccountUsed: (account) => { readAtRest(account); accountsChangedNow?.(); },
        // An agent turned out to stay on its account (or stopped): the Accounts panel's count changes (Tynn #1084).
        onMovesChanged: () => { accountsChangedNow?.(); accountStays.changed(); },
        // An agent held on the limit, or let go (Tynn #1089): the active-out rule looks again.
        onHeldChanged: () => { checkActiveOut(); },
        // Its CLI may be what does not run (Tynn #1525): checked now, and the last check's finding is said meanwhile.
        startUnexplained: (provider) => { void providerHealth.refresh(provider); return providerHealth.problem(provider); },
        // A cloud account whose sign-in has run out says so on its card (Tynn #1462), and so does a key that was refused (Tynn #1452).
        onTurnSignIn: (account, signedIn, startedAt) => { refusedSignIns.turned(account, signedIn); accountKeys.turned(account, signedIn, startedAt); },
        accountKey: (account) => accountKeys.forLaunch(account),
        keysRead: async () => { await keysLooked; return accountKeys.allRead(accounts.list()); },
        // Whether an agent is told to save its limit (Tynn #1441): asked as each prompt goes, so the setting and the readings are today's.
        saveNote: (provider, accountId, room) => saveNote({
            choice: saveNoteChoice(settings.snapshot()[SAVE_NOTE_SETTING]),
            switches: SWITCHED_BY_GENIE.includes(provider) && settings.snapshot()[ACTIVE_OUT_SETTING] === 'switch',
            provider, accountId, room, known: accountsToSwitchTo(), now: Date.now(),
            reading: (id) => headroomFeed.accounts().find((r) => r.accountId === id)?.room ?? null,
            refusedUntil: (id) => activeOutHost?.refusedUntil(provider, id) ?? null,
        }),
        userData: home,
        ...engineHostOptions,
        // On the agents' records by this host's own hand; no window hears them (Tynn #1685).
        ...sessionRecord.tells,
        // The servers Genie provides to every agent (Tynn #1017; the Fancy Dev Kit's fancy-ui), each switchable off per workspace.
        builtInMcpServers: BUILT_IN_MCP_SERVERS,
        // An agent's record, read per call (genie#1188), from this host's own registry: no window pushes records (Tynn #954).
        currentRecord: (id) => hostRegistry.find(id as AgentId) ?? null,
        // The window still plays the sound; the host decides whether the agent is nudged (it no longer asks a window to).
        onAction: (agentId, kind) => {
            engineHostOptions.onAction(agentId, kind);
            if (kind === 'replied') planKeepalive?.turnEnded(agentId, 'replied');
            // A hold (or its end) may change what the active-out line says (Tynn #1089).
            if ((kind === 'limited' || kind === 'replied') && activeOutNow) void activeOutNow.check().catch((error: unknown) => say(`when the active account runs out: ${error instanceof Error ? error.message : String(error)}`));
        },
        onTurnEnd: (agentId, cause) => { planKeepalive?.turnEnded(agentId, cause); },
        onPersonTurn: (agentId) => { planKeepalive?.personTurn(agentId); },
        serviceEnvFor: (workspaceId) => ({ ...engineHostOptions.serviceEnvFor(workspaceId), ...playwrightHost.envFor(workspaceId) }),
        // Interrupt or Stop this turn ends the agent's own Genie tool calls at once (Tynn #702).
        endToolCalls: (agentId, intent) => toolCalls.end(agentId, intent),
        // What the agent's workspace has off by default (Tynn #628), read from the registry at each launch.
        workspaceMcpOffFor: (record) => hostRegistry.workspaceMcpOff(record.workspaceId),
        // THE MCP SERVERS OF ITS WORKSPACE'S APPS (Tynn #1033), from its record as it is now, each where the router has its site now.
        appMcpServersFor: (record) => {
            const { servers, left } = appMcpServersFor(hostRegistry.find(record.id) ?? record, { sites: appSites(record.workspaceId), routes: hostingStack?.sites.routes() ?? [], trusted: !hostUntrustedNow(record), workspaceOff: hostRegistry.workspaceMcpOff(record.workspaceId) });
            for (const one of left) lifecycleLog(`app mcp left out agent=${record.id} server=${one.name}: ${one.why}`);
            return servers;
        },
        // A WORKSPACE NOT TRUSTED (genie#1519): its agent gets Genie's own words, never the folder's — and with no hosting
        // to read a verdict, no workspace is trusted.
        untrustedFilesFor: async (record) => {
            const workspace = hostRegistry.workspace(record.workspaceId);
            if (!workspace) return null;
            const view = hostingStack ? await hostingStack.trust.refresh(workspace.id).catch(() => null) : null;
            if (view !== null && view.trusted) return null;
            const tools = (mcp?.registrations() ?? []).map((r) => ({ name: r.definition.name, description: r.definition.description ?? '' }));
            return writeGenieInstructions(join(runtime, 'untrusted-agent'), tools, hostTynn?.status().signedIn === true ? 'tynn' : 'files');
        },
        withoutProjectFilesFor: async () => writeGenieInstructions(join(runtime, 'without-project-agent'), (mcp?.registrations() ?? []).map((r) => ({ name: r.definition.name, description: r.definition.description ?? '' })), hostTynn?.status().signedIn === true ? 'tynn' : 'files', 'plugin'),
        untrustedNow: (record) => hostUntrustedNow(record),
        // Work for a run launched trusted reads the verdict now (Tynn #364): the person's own yes as it is, else a fresh read.
        verdictNow: {
            durable: (record) => hostingStack?.trust.durable(record.workspaceId) === true,
            read: (record) => hostTrustedNow(record.workspaceId),
        },
        // WHICH ACCOUNT A HELD LOGIN IS ON (Tynn #699): the provider's own status command, read while a login is held; a
        // different account releases the agents held on it. Nothing to tell it by = no change.
        rateLimit: {
            accountOf: async (provider) => {
                if (!isAcpProvider(provider)) return null;
                const run = statusCommandFor(provider, providerBinary(provider as AgentRecord['provider']) ?? null);
                if (run === null) return null;
                const r = await execFileRunner(run.file, run.args, { shell: run.shell, cwd: home, timeoutMs: 30_000 });
                return r.exitCode === 0 ? accountIdentityFrom(r.streams.stdout) : null;
            },
        },
        // An agent's helpers keep their names, and an end not told yet is told, across a restart (Tynn #1426).
        helperLinks,
        // A linked window still hears the report; the recovery is the host's own (above).
        onMcpServers: withMcpRecovery(engineHostOptions.onMcpServers, mcpRecovery),
        // What Codex would not start with (Tynn #1246): the entries left out, on the agent's record, and whether a damaged one can go off.
        noteLeftOut: async (id, left) => (await phoneRegistryNow?.noteMcpLeftOut(id, left)) ?? left,
        codexSwitchOffered: (record) => { const place = codexPlaceOf(record); return place === null ? { may: false, why: null } : { may: codexOff.offered(place), why: codexOff.whyNot(place) }; },
        // A reading is stamped with whose it is; one after a while with no read of who is signed in asks again first (#854).
        onHeadroom: headroomArrival({ watch: identityWatch, attribution: readingAttribution, offer: offerReading }),
        // Doctor mode beside Genie holds the workspace it runs an agent in (core/genie-running.ts): a file read, here.
        heldElsewhere: (record) => {
            const hold = doctorHoldNow(home);
            return hold !== null && hold.workspaceId === record.workspaceId
                ? `doctor mode is running an agent in this workspace (pid ${hold.pid}); stop it there, or close doctor mode, then start ${record.name}`
                : null;
        },
        lifecycle: {
            spawned: (agentId, run, processes) => {
                spawnLedger.record({ kind: 'agent', ownerId: agentId, run, processes });
                lifecycleLog(`spawn kind=agent owner=${agentId} run=${run} pids=${describeProcesses(processes)}`);
            },
            launched: (agentId, run, pids) => { loadTold.agentStarted(agentId, run, pids); },
            phase: (agentId, run, phase) => { lifecycleLog(`agent start owner=${agentId} run=${run} phase=${phase}`); },
            // WHY each run started (Tynn #1085): one line per run, so a restart of every agent at once can be traced.
            starting: (agentId, run, why) => { lifecycleLog(agentRunLine(agentId, run, why)); kept.tell(); },
            startFault: (agentId, run, fault) => { lifecycleLog(startFaultLine(agentId, run, fault)); },
            asks: (agentId, run, why) => { lifecycleLog(`agent start owner=${agentId} run=${run} asks under all tools: ${why}`); },
            ended: (agentId, run, verdict) => {
                hostingNow?.processEnded();
                loadTold.agentEnded(agentId, run);
                // Before another run can begin: what is over its limit goes now (Tynn #1526).
                kept.stopped(agentId, host.helpersLeftNow(agentId));
                const untracked = verdict.untracked && verdict.untracked.length > 0 ? ` untracked=${verdict.untracked.join(',')}` : '';
                if (verdict.verified) {
                    spawnLedger.forget('agent', agentId, run);
                    lifecycleLog(`exit kind=agent owner=${agentId} run=${run} verified ended=${verdict.ended}${untracked}`);
                    return;
                }
                if (verdict.survivors.length > 0) spawnLedger.record({ kind: 'agent', ownerId: agentId, run, processes: verdict.survivors });
                lifecycleLog(`refused kind=agent owner=${agentId} run=${run} survivors=${describeProcesses(verdict.survivors)} reason=${verdict.reason}${untracked}`);
                // The provider itself is gone: its chat says that a command may still run.
                if (verdict.commandsOnly !== true) engine.callback({ name: 'stopUnverified', agentId, reason: verdict.reason });
            },
            straggler: (agentId, run) => lifecycleLog(`straggler kind=agent owner=${agentId} run=${run} output after stop, not recorded`),
            readingFailed: (agentId, run, pids) => { const line = `reading failed kind=agent owner=${agentId} run=${run} pids=${pids.join(',')}: the machine could not be read after the spawn, twice, so these are recorded with no start time`; say(line); lifecycleLog(line); },
        },
    });
    engine.attach(host);
    host.subscribe((id) => { kept.turnOver(id); });
    // The room on the disk, with the look at the chats' dates and never oftener.
    void kept.lookAtDisk();
    setInterval(() => { void kept.lookAtDisk(); }, CHAT_DATE_LOOK_MS).unref();
    hostForNotes = host;
    // A tool setting changed in any window or by a tool reaches the running session at once (Tynn #1192).
    followToolSetting(hostRegistry, host);
    keysAnsweredNow = () => { if (accountKeys.allRead(accounts.list())) host.keysAnswered(); };
    // Now the host exists: the active-out rule reads its held agents, and looks once at what is already known (Tynn #1089).
    activeOutHost = host;
    checkActiveOut();
    sessionsForInbox = host;
    /*
     * A WORKSPACE'S VERDICT CHANGES WHILE ITS AGENT RUNS (genie#1519, trust-verdict.ts), compared here, on the host's own
     * sessions. A restart is the graceful one: stop, the old run ended, the same conversation started, what it was owed.
     */
    // The settings an older Genie kept in an AGENT.md are in project.json before the first agent of that workspace starts (Tynn #1370).
    const settingsMoves = new AgentSettingsMoves({ log: say });
    // EVERY SESSION STARTS ON WHAT TYNN HAS FOR ITS AGENT (Tynn #1277).
    const sessionStarts = agentStart({
        start: (record, cwd, how) => comesBack.startedHere(record.id, how?.why, () => host.start(record, cwd, how)), running: (id) => host.probe(id)?.running === true,
        find: (id) => hostRegistry.find(id), beforeStart: async (id) => {
            const record = hostRegistry.find(id);
            if (record) await settingsMoves.beforeStart(hostRegistry.workspace(record.workspaceId), hostUntrustedNow(record));
            await agentSettingsNow?.beforeStart(id);
        }, stopping: () => shuttingDown,
        folder: (record) => { const dir = readingFolder(accounts.activeFor(record.provider)); return dir === undefined || cliReadings.wait('claude', dir) === null ? null : cliReadings.clear('claude', dir); },
        refusal: (record) => startRefusal({ registry: hostRegistry, missing: missingWorkspaces }, record),
        changed: (id) => phoneRegistryNow?.touchAgent(id),
    });
    waitingStarts = sessionStarts;
    host.setWaitingStarts(sessionStarts);
    const startAgent: AgentStart = sessionStarts.start;
    /** Who was stopped early for an update or a quit: on the lists, and started again when it is called off (Tynn #1535). */
    const comesBack = new ComesBack({
        host, lists: registryStore, drain: () => agentShutdown, find: (id) => hostRegistry.find(id), goOn: RESUME_AFTER_CALLED_OFF, say, log: lifecycleLog,
        start: (record) => startAgent(record, phoneCwd(record), { why: 'called-off' }), changed: () => { phoneRegistryNow?.touch(); },
        stopped: (id) => { updateHold.stopped(id); phoneRegistryNow?.touch(); }, marks: stoppedByPerson,
    });
    const trustRestart = trustRestartOf({
        host, find: (id) => hostRegistry.find(id),
        folderGone: (record) => missingFolderRefusal(missingWorkspaces, record, hostRegistry),
        start: (record, how) => startAgent(record, hostRegistry.workspace(record.workspaceId)?.path ?? osaHome, how),
    });
    hostVerdicts = new TrustVerdicts({
        agentsOf: (workspaceId) => hostRegistry.listAgents().filter((a) => a.workspaceId === workspaceId).map((a) => a.id),
        untrustedNow: (id) => { const record = hostRegistry.find(id); return record ? hostUntrustedNow(record) : false; },
        launchedUntrusted: (id) => host.launchedUntrusted(id),
        quiet: (id) => host.quiet(id),
        inTurn: (id) => host.inTurn(id),
        workWaiting: (id) => host.workWaiting(id),
        releaseWork: (id) => { host.releaseWork(id); },
        runOf: (id) => host.runOf(id),
        hold: (id, text) => host.holdForNextWork(id, text),
        withdraw: (id) => host.withdrawHeld(id),
        notice: (id, text) => { host.notice(id, text); },
        cut: (id) => host.cutForSetting(id),
        restart: (id) => trustRestart(id, 'trust'),
    });
    host.subscribe((id) => hostVerdicts?.check(id));
    // Locks on the agents' chats that a killed Genie or a restart of the computer left (Tynn #1251): moved aside, and logged by the store.
    void host.clearGoneLocks();
    /*
     * THE PHONE, WITH EVERY WINDOW CLOSED (Tynn #551, host split P5d.2): the same host API a window runs (host-alone-api.ts),
     * over a registry on this host's own registry store, this session host, its attention, inbox and approval stores, and
     * the workspaces' files. The remote host uses it for the phone's methods only while no window is connected.
     */
    // Its writes go the way a window's do (AgentStoresService), so genie-host's own model and every window follow them.
    let githubNow: GithubAccount | null = null;
    void githubOpening.then((account) => { githubNow = account; }, () => {});
    const hostScratch = scratchArea(home);
    // `Log in` for one ACCOUNT (Tynn #479): its own terminal and folder, its own status in that account's home. Signed in, THAT
    // account's signed-out agents restart and that account's hold opens; another account's agents are never touched.
    logins = new LoginHost({
        accountFor: (provider, accountId) => {
            if (!isAcpProvider(provider)) return null;
            return accountId === undefined ? accounts.activeFor(provider) : accounts.get(accountId);
        },
        scratch: () => hostScratch.directory(),
        log: say,
        terminals: terminalHost,
        // Where the window shows it is the window's: a person's click opens the route this returns the terminal for.
        openWindow: () => {},
        binaryFor: (provider) => providerBinary(provider as AgentRecord['provider']) ?? null,
        runStatus: (run, cwd) => execFileRunner(run.file, run.args, { shell: run.shell, cwd, timeoutMs: 30_000 }).then((r) => r.exitCode, () => 1),
        onSignedIn: (provider) => {
            // ONE HOME PER PROVIDER (Tynn #753): who is signed in is READ (S4) and recorded first: the book's active account is the
            // one now signed in, usage counts against it, and a hold lifts if that account has headroom. No agent is stopped or
            // started again; only the agents the provider had signed out are brought back.
            readingAttribution.signedIn(provider);
            if (isAcpProvider(provider)) refusedSignIns.signedIn(accounts.activeFor(provider).id);
            void providerHealth.refresh(provider);
            void (isAcpProvider(provider) ? readIdentity(provider) : Promise.resolve()).then(() => {
                afterSignedIn(provider, {
                    signedOutAgents: (p, id) => host.signedOutAgents(p, id),
                    restart: (id) => { void trustRestart(id as AgentId, 'signed-in').then((r) => { if (r.ok) host.prompt(id as AgentId, SIGNED_IN_AGAIN, 'genie'); }); },
                    resumeLimit: (p, id) => host.resumeLimit(p, id),
                });
            });
        },
    });
    const phoneRegistry = phoneRegistryNow = new Registry(new HostRegistryStore({ call: (store, method, args) => stores.call(store, method, args), registryDropped: () => registryStore.dropped }));
    await phoneRegistry.load({ name: hostname(), healthy: true });
    await phoneRegistry.assignMissingDefaults();
    sessionRecord.ready(phoneRegistry);
    // AN AGENT'S SETTINGS FOLLOW IT TO TYNN (Tynn #1005): after each registry write, at start, and when the account signs in again.
    let putOnAgent: ((agentId: string, settings: SyncedHere) => Promise<SyncAnswer>) | null = null;
    const settingsQueue = agentSettingsNow = agentSyncQueue({
        file: agentSyncFile(join(home, 'agent-sync', 'changes.json')),
        agents: () => hostRegistry.listAgents(),
        registered: (id) => hostRegistry.registered(id),
        bindings: (agent) => agentKeys.bindings(agent),
        purposeOf: (agent) => agentKeys.purposeOf(agent),
        tynn: () => hostTynn,
        // One door for each: what this machine keeps its own of (Tynn #1274) stays as it is for the others.
        applyNarrower: async (id, settings) => {
            if (settings.permissions) await phoneRegistry.setPermissions(id as AgentId, settings.permissions);
            if (settings.autoApprove !== undefined) await phoneRegistry.setAutoApprove(id as AgentId, settings.autoApprove);
            if (settings.accessScope) await phoneRegistry.setAccessScope(id as AgentId, settings.accessScope);
            phoneRegistry.touch();
        },
        // ...and what was changed elsewhere comes here (Tynn #1277), by the same doors as the agent's settings page.
        arrive: {
            providerHere: (provider) => providerHealth.installed(provider) && providerHealth.signedIn(provider),
            activity: (id) => (host.probe(id as AgentId)?.running !== true ? 'stopped' : host.quiet(id as AgentId) ? 'idle' : 'busy'),
            put: async (id, settings) => (putOnAgent ? putOnAgent(id, settings) : { ok: false, reason: 'Genie is still starting.' }),
            ready: () => tynnOpening.catch(() => null),
        },
        schedule: (ms, run) => { const timer = setTimeout(run, ms); timer.unref(); return () => clearTimeout(timer); },
        newId: () => randomUUID(),
        starts: startsWait,
        log: lifecycleLog,
        onView: (id) => { phoneRegistry.touchAgent(id as AgentId); phoneRegistry.touch(); },
    });
    stores.onEvent((event) => { if (event.store === 'registry') void settingsQueue.look('write'); });
    host.subscribe((id) => settingsQueue.free(id));
    void tynnOpening.then((account) => {
        let was = account.status().signedIn;
        account.onChange(() => { const now = account.status().signedIn; if (now && !was) void settingsQueue.look('signed-in'); was = now; });
    }, () => {}).finally(() => { void settingsQueue.look('start'); });
    phoneRegistry.setWorkspaceNamer(workspaceNameFor);
    // The Dashboard's comms (Tynn #956): this machine's window has been served from this registry since Tynn #898 2d-4b, and
    // the SessionHost's probe carries none, so the rows take them from the host's own inbox (main/dashboard-comms.ts).
    phoneRegistry.setProbe(withComms((id) => host.probe(id), (id) => own.inbox.involving(id, 2000)));
    phoneRegistry.setHandoffProbe((id) => own.attention.lastHandoff(id));
    phoneRegistry.setSafeMode(() => safeMode.view());
    phoneRegistry.setTynnMissing((id) => agentKeys.missing(id));
    // DELETED FOR EVERYONE, AND RESTORED (Tynn #1275): what is owed to Tynn is looked at at start, at each sign-in and by its own clock.
    const archive = agentArchive({
        file: agentSyncFile(join(home, 'agent-archive', 'waiting.json')),
        tynn: () => hostTynn,
        placeOf: async (id) => { const agent = phoneRegistry.find(id as AgentId); return agent ? agentKeys.placeOf(agent) : null; },
        // A record of one that is no longer on this computer holds no place.
        placeTaken: async ({ projectId, remoteId }) => (await agentKeys.whoIs(projectId, remoteId)).some((id) => hostRegistry.registered(id) !== false),
        projectOf: async (id) => {
            const path = phoneRegistry.workspace(id)?.path;
            // Only a project.json that is not there says that there is no link: one that cannot be read is said.
            return tynnProjectIdOf(path ? await readFileText(join(path, 'project.json'), 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; }) : null);
        },
        registered: (workspaceId, name) => phoneRegistry.agentsOf(workspaceId).some((a) => a.name.toLowerCase() === name.toLowerCase()),
        putBack: async (workspaceId, name) => { const path = phoneRegistry.workspace(workspaceId)?.path; return path ? putBackFromTrash(path, agentFiles(name)) : null; },
        restored: async (workspaceId, name) => {
            const agent = phoneRegistry.agentsOf(workspaceId).find((a) => a.name.toLowerCase() === name.toLowerCase());
            if (!agent) return;
            await agentKeys.restored(agent);
            void tynnRecovery?.recover();
        },
        schedule: (ms, run) => { const timer = setTimeout(run, ms); timer.unref(); return () => clearTimeout(timer); },
        now: Date.now,
        newId: () => randomUUID(),
        onChange: () => phoneRegistry.touch(),
        log: lifecycleLog,
    });
    phoneRegistry.setLeaving((id) => archive.of(id));
    void agentKeys.owedFromBefore().finally(() => phoneRegistry.touch());
    void tynnOpening.then((account) => {
        let was = account.status().signedIn;
        account.onChange(() => { const now = account.status().signedIn; if (now !== was) void archive.settle(); was = now; });
    }, () => {}).finally(() => { void archive.settle(); });
    // AN AGENT THIS HOST IS ABOUT TO START IS NOT STOPPED (Tynn #1164): said beside its row to every window, station and phone.
    phoneRegistry.setStoppedByPerson((id) => stoppedByPerson.has(id));
    phoneRegistry.setEnding((id) => host.endingOf(id));
    phoneRegistry.setComing((id) => (sessionStarts.starting(id) ? { phase: 'starting' as const, words: sessionStarts.words(id) ?? '', now: true as const } : null) ?? (host.endedForShutdown(id) ? { phase: 'starting' as const, words: 'Stopped for Genie’s restart; it starts again by itself. What you write now is sent then.', now: true as const } : null) ?? restoreStates.coming(id, { held: providerHold.words(hostRegistry.find(id)?.provider ?? '') ?? mcpHold.words(GENIE_MCP), refusal: host.refusals.get(id) ?? null, refusalHeld: host.startHeld(id) }));
    // THE ACTIVITY RECORDER READS THE SAME ESTATE (Tynn #1139): an agent's row as it is when its event lands (a reply's first
    // line, a plan's step), and each snapshot against the last for the Deck's and the board's events, as a window's diff did.
    activityAgentNow = (agentId) => {
        const s = phoneRegistry.snapshot();
        const row = (s.osAgent ? [...s.agents, s.osAgent] : s.agents).find((a) => a.id === agentId);
        return row ? cueAgentOf(row) : undefined;
    };
    phoneRegistry.subscribe((s) => activityRecorder.snapshot({ deckItems: s.deckItems, agents: alertAgents(s.agents) }));
    phoneRegistry.subscribe((s) => activityRecorder.limits(s.osAgent ? [...s.agents, s.osAgent] : s.agents));
    // Leaving (or a held item) is pushed at once (Tynn #1076): this registry is read only when touched, so with nothing
    // running to push a snapshot, Leave safe mode cleared the host and the banner stayed up.
    safeMode.onChange(() => { phoneRegistry.touch(); });
    phoneRegistry.setHangNotice(() => crashState.view().notice);
    phoneRegistry.setObservedProbe((id) => takeOverHost.probe(id));
    const workspaceColors = new WorkspaceColors({ fs: nodeEnvelopeFs(), change: changeProjectJson, mayReadFolder: (path) => hostRegistry.workspaceStates().find((w) => w.path === path)?.asleep !== true, onChanged: () => phoneRegistry.touch() });
    phoneRegistry.setWorkspaceColorer((path) => workspaceColors.colorOf(path));
    phoneRegistry.setMissingWorkspaces((id) => missingWorkspaces.isMissing(id));
    // THE DASHBOARD'S WORKSPACE COLOURS (Tynn #956): this machine's Dashboard is this registry's since Tynn #898 2d-4b, and no
    // pass ever ran here: every swatch blank, every comms arc the fallback violet. This pass writes no colour it assigns: a
    // window's pass, in the same rail order, asks for the same ones to be written (projectJson.write, below, Tynn #1370), so with
    // no window open no project.json gets one. A person's choice (workspaces.setColor, `set`) is written here too.
    followWorkspaceColors(phoneRegistry, workspaceColors);
    const phoneAgents = () => Object.fromEntries(hostRegistry.listAgents().map((a) => [a.id as string, { name: a.name, workspaceId: a.workspaceId }]));
    /*
     * WHAT AGENTS ASKED TYNN FOR, DECIDED IN THE DECK (Tynn #1184). Its `answer` is handed to the features' deck alone (the
     * person's click), never to the MCP server below. Making and starting the agent are the person's own Add agent and Start.
     */
    const tynnApprovesFile = join(home, 'tynn-approves.json');
    const tynnApprovals = new TynnApprovals({
        tynn: { signedIn: () => tynnAccountNow?.status().signedIn === true, credentialId: () => tynnAccountNow?.credentialId() ?? null, person: () => tynnAccountNow?.savedUserId() ?? null, request: (path, init) => tynnRequest(path, init) },
        workspaceOf: (projectId) => hostRegistry.listWorkspaces().find((w) => w.asleep !== true && tynnProjectOf(w.path) === projectId)?.id ?? null,
        agentNamed: (workspaceId, name) => hostRegistry.listAgents().find((a) => a.workspaceId === workspaceId && a.name === name) ?? null,
        create: madeHere(() => phoneApi, (workspaceId) => String(settings.snapshotFor(workspaceId).default_agent ?? 'claude')),
        start: async (agentId) => {
            if (host.probe(agentId as AgentId)?.running === true) { tynnRecovery?.kick(); return { ok: true }; }
            if (!phoneApi) return { ok: false, reason: 'Genie’s agents are still starting' };
            const started = await phoneApi.invoke('agents.restart', [agentId, 'graceful']) as { ok: boolean; reason?: string; held?: true } | null;
            if (started?.held) return { ok: true, held: true };
            return started?.ok === false ? { ok: false, reason: started.reason ?? 'it could not be started' } : { ok: true };
        },
        running: (agentId) => host.probe(agentId as AgentId)?.running === true,
        // An Approve is on disk until its agent runs (Tynn #1196): its request, never a key or a token (KeptApprove).
        kept: { load: () => readKeptFile(tynnApprovesFile), save: (rows) => writeJsonAtomic(tynnApprovesFile, rows, PRIVATE_FILE) },
        held: safeNow,
        log: say,
    });
    const councilMail = councilMailer(own.inbox, (id) => hostRegistry.anyAgent(id)?.workspaceId ?? '', (id) => hostRegistry.workspaceSlugs().get(id) ?? id);
    /*
     * THE COUNCILS AGENTS ASK FOR (Tynn #867). Their cards and answers go through the councils' notices, which are the owner's
     * windows' alone.
     */
    const councilAsks: Pick<CouncilRequestPorts, 'home' | 'owner' | 'agent' | 'find' | 'slugs' | 'env' | 'stopped' | 'send' | 'log'> = {
        home, owner: () => councilOwner(tynnAccountNow), agent: (id) => { const a = hostRegistry.anyAgent(id); return a ? { name: a.name, workspaceId: a.workspaceId } : null; },
        find: (named) => {
            const found = resolveOnRoster(named, hostRegistry.listAgents(), hostRegistry.workspaceSlugs());
            if (found.kind === 'one') return { id: found.id, name: hostRegistry.anyAgent(found.id)!.name };
            throw new CouncilError(found.kind === 'ambiguous' ? `More than one agent is called ${named}: say which, as ${found.forms.join(' or ')}. Nothing was asked` : `There is no agent ${JSON.stringify(named.slice(0, 80))} here. Nothing was asked`);
        },
        slugs: () => hostRegistry.workspaceSlugs(), env: (workspaceId) => councils.env(workspaceId), stopped: () => councilNotices.stoppedBy(), send: councilMail, log: say,
    };
    const councilRequests: CouncilRequests = new CouncilRequests({
        ...councilAsks, waiting: (agent) => memberChanges.waiting(agent), make: (plan) => makeCouncil(councils.store(), councils.desk, plan, (id) => hostRegistry.anyAgent(id)?.name ?? id),
    });
    councils.asks = (me, input) => councilRequests.ask(me, input);
    // Other members in a council that is there (Tynn #1394), on the same Deck and by the same owner.
    const memberChanges = new CouncilChanges({ ...councilAsks, store: () => councils.existing(), desk: councils.desk, waiting: (agent) => councilRequests.waiting(agent) });
    councils.asksChange = (me, input) => memberChanges.ask(me, input);
    /*
     * THE COUNCILS' MAIL AND THE PERSON'S DECISIONS (Tynn #866). Its `answer` is handed to the features' deck alone, as
     * tynnApprovals' is. The mail is Genie's own and starts no agent: it is read with the agent's next work (#1868).
     */
    const councilNotices = new CouncilNotices({
        store: () => councils.existing(),
        owner: () => councilOwner(tynnAccountNow),
        // Asleep ones too: their mail waits for them.
        agent: (id) => { const a = hostRegistry.anyAgent(id); return a ? { name: a.name, workspaceId: a.workspaceId } : null; },
        unread: (id) => hostRegistry.registered(id) === null,
        env: (workspaceId) => councils.env(workspaceId),
        send: councilMail, requests: askedTogether(councilRequests, memberChanges),
        remove: (council, member) => councils.desk.remove(council, member),
        log: say,
    });
    // DEPLOYMENT (Tynn #874): the plans that wait are on the Deck, and its `answer` is handed to the features' deck alone, as the councils' is.
    const toProviders = proxyMemory.then((memory) => atTestClouds(deployFetch({ proxyRoutes: (url) => memory.routesFor(url), log: say })));
    const deployment = deployHost({
        home, keychain, adapters: deployAdapters, log: say, fetch: async (...all) => (await toProviders)(...all), canStopManaging: true,
        repos: async (id) => { const at = hostRegistry.workspace(id)?.path; return at === undefined ? { ok: true, repos: [] } : workspaceRepos(at); },
        agentId: (name, workspaceId) => hostRegistry.listAgents().find((a) => a.workspaceId === workspaceId && a.name === name)?.id ?? null,
        tell: async (to, { key, subject, level, text }) => {
            const source = { kind: 'genie', id: 'deployment', name: 'Deployment', workspaceId: hostRegistry.anyAgent(to)?.workspaceId ?? '' } as const;
            await own.inbox.send({ from: appSenderId(source), to: to as AgentId, text, key, app: { source, label: appSenderLabel(source, hostRegistry.workspaceSlugs().get(source.workspaceId) ?? source.workspaceId), subject, level } });
        },
    });
    const deployWatch = new DeployWatch({
        deployment, file: join(home, 'deploy', 'watch.json'),
        workspaces: () => hostRegistry.listWorkspaces().filter((w) => w.asleep !== true).map((w) => w.id),
    });
    // A chat that is not being saved (Tynn #1251), while its agent is here; its session's change touches the estate (`host.subscribe`).
    const chatsNotSaved = () => host.chatsNotSaved().flatMap(({ agentId, state }) => {
        const agent = hostRegistry.find(agentId);
        return agent ? [notSavedDeckItem({ agentId, agentName: agent.name, workspaceId: agent.workspaceId, state })] : [];
    });
    // A move that was cut off and waits, and how one ended, until it is read (Tynn #1778).
    const cutMoves = () => (movesNow?.cut() ?? []).map((cut) => cutMoveItem(cut, workspaceNamed(cut.workspaceId) ?? 'the workspace'));
    const movesTold = () => (movesNow?.told() ?? []).map((told) => moveToldItem(told, workspaceNamed(told.workspaceId) ?? 'the workspace'));
    // The agents' mail, while it cannot be opened (Tynn #1257).
    const mailClosed = () => { const closed = own.inbox.closed(); return closed ? [mailClosedDeckItem(closed)] : []; };
    // That it was damaged, until the person closes it (Tynn #1684).
    const mailLost = () => { const lost = own.inbox.lost(); return lost ? [mailLostDeckItem(lost)] : []; };
    // The list of paired devices: damaged, until the person closes it, or not readable while that is so (Tynn #1733).
    const pairedDevices = () => {
        const { remote } = remoteAccessHost, lost = remote.devicesLost(), unread = remote.devicesUnread();
        return [...(lost ? [devicesLostDeckItem(lost, remote.hostName)] : []), ...(unread ? [devicesUnreadDeckItem(unread, remote.hostName)] : [])];
    };
    // What somebody else let an agent do, while it waits for the person's word (Tynn #1277).
    const waitsSeen = Date.now();
    const agentsWider = () => settingsQueue.waiting().flatMap((w) => { const agent = hostRegistry.find(w.agentId); return agent ? [widerDeckItem(agent, w, waitsSeen)] : []; });
    const featureDeckItems = () => assembleDeckItems({
        workspaces: hostRegistry.listWorkspaces(),
        workspaceName: workspaceNameFor,
        approvals: [...approvals.deckItems(), ...tynnApprovals.items(), ...deployment.deck.items(), ...councilNotices.items()],
        // What its hosting asks, and what waits for a window to ask it in (WindowElevation): before the split a window read the
        // latter from the hosting replica's dump; genie-host's own Deck says it now, to deck.watch and every client (2g-4d E2b).
        trust: [...(hostingStack?.trustDeckItems() ?? []), ...hostingElevation.deckItems()],
        notices: [...attachHost.items(), ...limitNotices.items(Date.now()), ...playwrightInstaller.items(), ...phpPatchNotices.items(), ...deployWatch.items(), ...notStarted.items(), ...terminalAsks.items(), ...cutMoves(), ...movesTold(), ...stalledTurns.items(), ...chatsNotSaved(), ...mailClosed(), ...mailLost(), ...pairedDevices(), ...accountStays.items(), ...agentsWider(), ...diskNotices(), ...securityNotices.items(), ...complianceHeld.items(), ...councilNotices.notices()],
        attention: own.attention,
        inbox: own.inbox,
        agents: phoneAgents(), workspaceColor: path => workspaceColors.colorOf(path),
        asker: askerLiveFrom({ known: () => true, engine: () => host, takeOvers: () => takeOverHost }),
        stoppedByPerson: (id) => stoppedByPerson.has(id),
    });
    phoneRegistry.setDeckSource(featureDeckItems);
    hostErrors.onChange(() => phoneRegistry.touch());
    // From here what is not on the Deck has left it (Tynn #1188), except a request to Tynn whose list is not read yet, and what a council asks before the councils are.
    activityRecorder.deckReadable((id) => (id.startsWith(TYNN_APPROVAL_DECK_PREFIX) ? tynnApprovals.isRead(id) : id.startsWith(COUNCIL_DECK_PREFIX) ? councilNotices.isRead() : true));
    // A PHP security patch Genie installed by itself (Tynn #1066) is on the Deck at once, not at the next estate change.
    phpPatchNotices.onChange(() => phoneRegistry.touch());
    deployWatch.onChange(() => phoneRegistry.touch());
    notStarted.onChange(() => phoneRegistry.touch());
    terminalAsks.onChange(() => phoneRegistry.touch());
    own.inbox.onLost(() => phoneRegistry.touch());
    // The same for the notices about the list of paired devices, and only when one of them changed (Tynn #1733).
    const devicesNow = () => pairedDevices().map((item) => `${item.id} ${item.why}`).join(' ');
    let devicesSaid = devicesNow();
    remoteAccessHost.remote.onChange(() => { const now = devicesNow(); if (now !== devicesSaid) { devicesSaid = now; phoneRegistry.touch(); } });
    // Open again: what an earlier run promised an agent is sent now, as at a start.
    own.inbox.onOpen((open) => { phoneRegistry.touch(); if (open) void complianceMail.tellLost(); });
    // A security alert raised, handled by an agent or dismissed (Tynn #1118) is on the Deck at once.
    securityNotices.onChange(() => phoneRegistry.touch());
    tynnApprovals.onChange(() => phoneRegistry.touch());
    // An approved agent the person started themselves ends its notice and its kept Approve at once (Tynn #1203).
    host.subscribe((id) => { void tynnApprovals.seen(hostRegistry.find(id)?.name); });
    complianceHeld.onChange(() => phoneRegistry.touch());
    councilNotices.onChange(() => phoneRegistry.touch());
    /** Looks first a minute after the start: the workspaces' agents come before it. */
    const deployFirst = setTimeout(() => { void deployWatch.look(); }, 60_000);
    deployFirst.unref();
    const deploymentsChanged = (): void => { phoneRegistry.touch(); for (const { id } of hostRegistry.listWorkspaces()) for (const listener of [...deployChanges]) listener(id); };
    deployment.onChange(deploymentsChanged);
    deployPageNow = new DeployPageHost({
        deployment, adapters: deployAdapters, listen: listenForAnswer, changed: deploymentsChanged,
        workspaces: () => hostRegistry.listWorkspaces().filter((w) => w.asleep !== true).map((w) => ({ id: w.id, name: workspaceNameFor(w.path) })),
        repos: async (id) => { const at = hostRegistry.workspace(id)?.path; return at === undefined ? { ok: true, repos: [] } : workspaceRepos(at); },
    });
    councilPageNow = new CouncilPage({
        store: () => councils.existing(), create: () => councils.store(), desk: councils.desk, proofs: councils.proofs, owner: () => councilOwner(tynnAccountNow),
        stopped: () => councilNotices.stoppedBy(), check: () => councilNotices.tick(), saveCopy: () => councils.saveCopy(), setAside: () => councils.setAside(),
        agent: (id) => hostRegistry.anyAgent(id), agents: () => hostRegistry.listAgents(),
        workspaces: () => [...hostRegistry.workspaceSlugs()].map(([id, slug]) => ({ id, slug })), env: (workspaceId) => councils.env(workspaceId),
        weigh: (...args) => councilNotices.weigh(...args),
    });
    const councilsChanged = (): void => { for (const listener of [...councilChanges]) listener(); };
    councils.onChange(councilsChanged);
    // That they stopped or run again, and who is signed in: neither is written in them.
    councilNotices.onChange(councilsChanged);
    void tynnOpening.then((account) => { account.onChange(councilsChanged); councilsChanged(); }, () => {});
    // What this host can measure itself: the flows in flight (they run here, and each window's title bar shows them: Tynn #707,
    // #1737), mail agents have not collected, the OS agent working, and GitHub blocking (its own GitHub account, Tynn #959).
    phoneRegistry.setSignals(() => ({
        flowsRunning: hostFlows.list().filter((f) => f.inFlight).length,
        ...flowPillSignals(hostFlows.list(), Date.now()),
        uncollectedMail: hostRegistry.listAgents().reduce((n, a) => n + own.inbox.unread(a.id).filter((m) => !restsUntilWork(m.from)).length, 0),
        githubBlocked: (githubAccountNow?.view().signal ?? null) !== null,
        osAgentWorking: (() => { const os = hostRegistry.listAgents().find(isOsAgent); return os ? host.probe(os.id)?.turnState === 'working' : false; })(),
    }));
    // Its snapshot follows the stores and the sessions, coalesced as the window's is, and only while no window is
    // connected: a snapshot is built on every touch, and with a window open the window answers.
    // The estate every remote client hears, pushed whether or not a window is connected (Tynn #898).
    const phoneEstate = new Coalescer<'estate'>({ intervalMs: AGENT_PUSH_INTERVAL_MS, flush: () => { phoneRegistry.touch(); }, schedule: realSchedule, now: () => Date.now() });
    const phoneTouch = () => { phoneEstate.request('estate'); };
    // THE DECK FOLLOWS THE FRONT DOOR (Tynn #1010): its Trust item (trustDeckItems) is read with the estate, which only a
    // store, a session, an approval or a Take Over touched. A front-door change touches it too, so the item appears and
    // leaves on deck.watch and the phones when the trust changes, not when something else happens to push.
    hostingStack?.onFrontDoorChange(() => { phoneTouch(); });
    // An elevation that starts or stops waiting for a window: the Deck says it (2g-4d E2b).
    hostingElevation.onChange(() => { phoneTouch(); });
    // What could not be restored (P7.3) changed: a sign-in landed, an item was put away, the first look finished. The Deck
    // is read with the estate, so a window already watching hears it now, not when something else happens to push.
    attachHost.onChange(() => { phoneTouch(); });
    // EVERY NOTICE ON THE DECK PUSHES WHEN IT CHANGES (Tynn issue #770). A rate-limit notice fired, dismissed or past its
    // window's reset, a Playwright install that failed or was put away, a stalled turn: each is read with the estate, and
    // none touched it — so the owner's Dashboard kept a reset window's notice, and Dismiss left a dismissed one on screen.
    limitNotices.onChange(() => { phoneTouch(); });
    accountStays.onChange(() => { phoneTouch(); });
    kept.onNotice(() => { phoneTouch(); });
    playwrightInstaller.onChange(() => { phoneTouch(); });
    stalledTurns.onChange(() => { phoneTouch(); });
    flowsService.onEvent(() => { phoneTouch(); });
    stores.onEvent((event) => { if (event.store === 'registry') void phoneRegistry.refresh(); else phoneTouch(); });
    // The registry was written (P7): a workspace added, or pointed at another folder, is looked at now.
    stores.onEvent((event) => { if (event.store === 'registry') { void missingWorkspaces.check(); } });
    host.subscribe(() => phoneTouch());
    approvals.onChange(phoneTouch);
    takeOverHost.onChange(phoneTouch);
    const phoneFiles = new FilesHost({
        // DELETE GOES TO THE OS TRASH (Tynn #844), never an erase: Electron's, so a window on this machine does it (step
        // 2d-4b, a window-local client operation). This host has confined the path; the window checks it again.
        trash: async (absolutePath) => { if (!engineRef) throw new Error('Genie is still starting; try again in a moment'); await engineRef.windowOp(null, 'trash', [absolutePath]); },
        gitStatus: gitFileStatus,
        gitShowHead,
        gitTree: gitTreeStatus,
        workspace: (id) => hostRegistry.workspace(id),
        agentsOf: (workspaceId) => hostRegistry.listAgents().filter((a) => a.workspaceId === workspaceId).map((a) => ({ id: a.id, name: a.name })),
        eventsOf: (agentId) => {
            const record = hostRegistry.find(agentId);
            return record ? fileEventsOf(host.rowsFor(record.id), { id: record.id, name: record.name }) : [];
        },
    });
    const phoneCwd = (record: AgentRecord): string => hostRegistry.workspace(record.workspaceId)?.path ?? osaHome;
    // Each record is told to every window: one of Genie's own at start, or of a sync that failed, has no answer to bring it (Tynn #1233).
    const featureFilesHealth = new AgentFilesHealth(() => featureChanged());
    // A registered workspace's folder takes Genie's files only once trusted; a no is said on its Settings, and is not the last
    // word (Tynn #1231). With no hosting, the person's yeses are read from their record alone.
    const withoutHosting = hostingStack ? null : trustWithoutHosting({ recordFile: join(home, 'runtime', 'workspace-trust.json'), workspaces: () => hostRegistry.workspaceStates() });
    if (withoutHosting) workspacesListeners.add(() => withoutHosting.workspacesChanged());
    const agentFilesTrust = filesTrust({ workspaces: () => hostRegistry.workspaceStates(), trust: hostingStack?.trust ?? withoutHosting!.trust, hosting: hostingStack !== null, health: featureFilesHealth, folderThere: nodeIsDirectory });
    const featureFiles = featureWorkspaceFiles({ mayWriteInto: (folder, source) => agentFilesTrust.may(folder, 'docs', source), settings, health: featureFilesHealth,
        tools: () => mcp?.status().tools ?? [], tracking: () => tynnAccountNow?.status().signedIn ? 'tynn' : 'files', notWritten: (folder) => filesAgain.notWritten(folder) });
    const filesAgain = configAgain({ write: (path) => featureConfig(path), there: (path) => hostRegistry.workspaceStates().some((w) => w.path === path && !w.asleep), changed: (path) => { void featureFiles.syncAgentDocs(path); } });
    const featureConfig = async (workspacePath: string, source: import('../core/agent-files-health.js').SyncSource = 'start') => {
        if (!await agentFilesTrust.may(workspacePath, 'config', source)) return [];
        const endpoint = mcp?.endpoint();
        if (!endpoint) {
            const reason = 'Genie’s own MCP server is still starting; Genie writes this by itself once it serves';
            featureFilesHealth.config(workspacePath, [{ label: 'Genie MCP', ok: false, error: reason }], Date.now(), source);
            throw new Error(reason);
        }
        const values = settings.snapshot();
        const results = await withConfig(workspacePath, () => writeWorkspaceConfig({ workspacePath, endpoint, flags: {
            mcp_sync_claude: values.mcp_sync_claude !== false, mcp_sync_cursor: values.mcp_sync_cursor !== false,
            mcp_sync_codex: values.mcp_sync_codex !== false, mcp_sync_hooks: values.mcp_sync_hooks !== false,
        } }));
        if (results.some((r) => !r.ok)) await agentFilesTrust.may(workspacePath, 'config', source); // Its folder went meanwhile: written when it is back.
        featureFilesHealth.config(workspacePath, [...results], Date.now(), source);
        filesAgain.heard(workspacePath, results);
        return results;
    };
    const featureIssueWatch = new IssueWatchReplica();
    featureIssueWatch.apply({ kind: 'dump', dump: issueWatch.dump() });
    issueWatch.onEvent(event => { featureIssueWatch.apply(event); featureChanged(); });
    const featureFirewallReader = firewallReader(() => readFirewallRule(REMOTE_PORT), { minIntervalMs: 5000 });
    const proxyMemoryNow = await proxyMemory;
    const downloadFeature = featureDownload({ proxyRoutes: url => (proxyMemoryNow?.routesFor(url) ?? [{ kind: 'direct' }]) });
    // TAILSCALE, LIVE (Tynn #748, #749): one installer per Install, read again on its own while Genie waits for it to be
    // installed or signed in, and remote access applied the moment it is connected: never a relaunch to notice it.
    const tailscaleNow = tailscaleLive({ probe: () => getTailscaleStatus(), install: () => toolLanes.run({ lanes: [PACKAGES], says: 'the Tailscale install', run: () => installTailscale({ download: url => downloadFeature(url) }) }),
        up: () => tailscaleUp(), online: () => remoteSwitch.apply(), changed: () => featureChanged(), say });
    void tailscaleNow.refresh();
    /*
     * A PROVIDER CLI'S UPDATE DRAINS ITS AGENTS (Tynn #1067; the owner: "when updating cli it should send a stop command to all
     * running agents like genie upgrade process"). The host update's drain (P6-2, AgentShutdownDrain), for that provider's
     * running agents only: told, given up to 120 seconds to reach a safe point (a thumbsUp "shutdown" ends the wait early),
     * stopped and waited for; the CLI updated; each started again on its conversation, the ones cut mid-turn told to carry on.
     */
    const cliDrains = new Set<AgentShutdownDrain>();
    const hostCliDrain: NonNullable<NonNullable<FeaturePorts['toolchain']>['cliDrain']> = (provider, label, progress, update) => drainedCliUpdate(provider, label, {
        agents: () => hostRegistry.listAgents().map((a) => {
            const session = host.probe(a.id);
            return { id: a.id, name: a.name, provider: a.provider, running: session?.running === true, inTurn: session?.inTurn === true };
        }),
        waitForSafe: async (ids) => {
            const scoped = new AgentShutdownDrain({
                agents: () => hostRegistry.listAgents().filter((a) => ids.includes(a.id)).map(({ id, name }) => {
                    const session = host.probe(id as AgentId);
                    return { id, name, running: session?.running === true, inTurn: session?.inTurn === true };
                }),
                notify: (id) => { host.handOff(id as AgentId, `Genie is about to update ${label}, which this session runs on. Finish your current turn at a safe point; do not start new work. If you are ready sooner, call thumbsUp with reason "shutdown". Genie waits up to 120 seconds, then stops this session, updates ${label} and starts it again on this conversation.`, 'genie', { retold: true }); },
            });
            cliDrains.add(scoped);
            try {
                const outcome = await scoped.begin('upgrade', () => {});
                return { interrupted: outcome.interrupted.map((a) => a.id) };
            } finally {
                cliDrains.delete(scoped);
            }
        },
        ...stopToStartAgain(host, async (id, resume) => {
            const record = hostRegistry.find(id);
            if (!record) return { ok: false, reason: 'it is no longer registered here' };
            const started = await startAgent(record, phoneCwd(record), { why: 'cli-update' });
            if (!started.ok) return started;
            await host.deliverOwed(record.id, resume ? { text: resumeAfterCliUpdate(label), by: 'genie' } : undefined);
            return { ok: true };
        }),
        progress,
        log: (line) => { say(line); lifecycleLog(line); },
    }, update, (outcome) => (outcome.kind === 'repaired' ? null : outcome.reason));
    // PHP'S CACHE FILES HAVE A LIMIT (Tynn #1245): looked at once the sites are up, then every hour. Only PHP on Windows keeps such files.
    const phpCache = process.platform === 'win32' ? new PhpCacheKeeper({ ...phpCacheInputs(home), log: (line) => { say(line); lifecycleLog(line); } }) : undefined;
    if (phpCache) keepPhpCache(phpCache);
    const nativeToolchain = nativeFeatureToolchain({ home, lanes: toolLanes, cliDrain: hostCliDrain, cliReading: (provider, read) => cliReadings.run(provider, read), providerHealth, savedPath, ...(phpCache ? { phpCache } : {}), download: downloadFeature, busy: step => hostFeatures?.busy(step),
        composerChanged: () => { void hostFeatures?.refreshComposer(); },
        newestCame: (tool) => { hostFeatures?.toolFound(tool); },
        languagesChanged: (langs) => { void hostFeatures?.refreshToolchain(langs).catch((error: unknown) => { say(`toolchain versions: ${String(error)}`); }); },
        log: (line) => { say(line); lifecycleLog(line); },
        // PHP security patches within a line (Tynn #1066): the php sites, a restart onto the new patch, the person's Deck
        // and the agents of each workspace with a site on it, told by Genie (an app's message, read as data).
        phpPatch: {
            sites: () => (hostingStack?.sites.list() ?? []).filter(site => site.serve?.mode === 'php').map(site => ({
                id: site.id, name: site.name, host: site.host, workspaceId: site.workspaceId,
                pin: site.serve?.mode === 'php' && site.serve.version ? site.serve.version : null,
                running: site.state === 'running' || site.state === 'starting' || site.state === 'restarting',
            })),
            notices: phpPatchNotices,
            tellAgents: async (workspaceId, subject, text) => {
                const source: AppSource = { kind: 'genie', id: 'php-updates', name: 'PHP updates', workspaceId };
                const app: AppMessageMeta = { source, label: appSenderLabel(source, hostRegistry.workspaceSlugs().get(workspaceId) ?? workspaceId), subject, level: 'info' };
                for (const agent of hostRegistry.listAgents().filter(a => a.workspaceId === workspaceId)) {
                    await own.inbox.send({ from: appSenderId(source), to: agent.id as AgentId, text, app });
                }
            },
            log: (line) => { say(line); lifecycleLog(line); },
            changed: (view) => { hostFeatures?.setToolchainPhp(view); },
        },
        // A NEW PATCH TAKES THE OLDER ONE'S PLACE (Tynn #1237, main/patch-replace.ts). With no hosting here the sites are not
        // known, and nothing is removed.
        ...(hostingStack ? { patches: {
            sites: () => hostingStack.sites.list().flatMap((site) => (site.serve?.mode === 'php' ? [{ id: site.id, host: site.host, pin: site.serve.version || null, running: site.state === 'running' || site.state === 'starting' || site.state === 'restarting' }] : [])),
            moveSite: (id: string, to: string, back: string) => hostingStack.sites.movePhp(id, to, back),
            inUse: async (dir: string) => programsUnder(dir, await listProcessesAsync()),
            restartUsers: async (dirs: readonly string[]) => {
                const kept = processSupervisor.list().filter((p) => p.commandRun !== true && p.state === 'running');
                const names: string[] = [];
                const sitesDone = new Set<string>();
                for (const id of keptProcessesUnder(dirs, await listProcessesAsync(), kept)) {
                    const site = hostingStack.sites.list().find((s) => s.processIds.includes(id));
                    // A php site's workers were moved one by one (movePhp); one that could not be moved keeps running as it is.
                    if (site?.serve?.mode === 'php' || (site && sitesDone.has(site.id))) continue;
                    if (site) { sitesDone.add(site.id); hostingStack.sites.restart(site.id); names.push(site.host); }
                    else if (processSupervisor.restart(id)) names.push(kept.find((p) => p.id === id)?.name ?? id);
                }
                return names;
            },
            log: (line: string) => { say(line); lifecycleLog(line); },
        } } : {}),
        activity: async () => ({
            sessions: hostRegistry.listAgents().filter(a => host.probe(a.id)?.running === true).map(a => ({ label: a.name, provider: a.provider })),
            processes: processSupervisor.list().filter(p => p.state === 'running' || p.state === 'restarting').map(p => ({ id: p.id, label: p.name, command: processSupervisor.command(p.id) ?? '' })),
            engines: (await hostingStack?.engineStatuses() ?? []).filter(e => e.status === 'running').map(e => e.instance.containerName ?? `${e.instance.engine} ${e.instance.version}`),
        }),
    });
    // One update of a CLI at a time: the person's Update waits for the start's own (Tynn #1153).
    const heldTool = (tool: string): string | null => {
        const provider = START_PROVIDERS.find((p) => PROVIDER_TOOL[p] === tool);
        return provider !== undefined && providerHold.words(provider) !== null ? `Genie is already checking or updating ${providerName(provider)}; try again when that is done` : null;
    };
    const cliToolchain = withCliReadings(withCloudPrograms(nativeToolchain, cloudPrograms));
    toolchainReady(nativeToolchain);
    const featureNative: typeof nativeToolchain = {
        ...cliToolchain,
        update: async (tool, ...rest) => { const held = heldTool(tool); return held !== null ? { kind: 'refused', reason: held } : cliToolchain.update(tool, ...rest); },
        ...(cliToolchain.repairCli ? { repairCli: async (provider, progress) => { const held = heldTool(PROVIDER_TOOL[provider] ?? ''); return held !== null ? { kind: 'refused' as const, reason: held } : cliToolchain.repairCli!(provider, progress); } } : {}),
    };
    // PHP STAYS ON THE NEWEST PATCH OF ITS LINE (Tynn #1066): php.net read and the security patches due applied a minute
    // after start (the sites are up by then, so they are restarted onto it), then every six hours. Never rejects.
    // Then every language's older patches that earlier updates left behind (Tynn #1237).
    const phpPatchPass = (): Promise<void> => {
        return (async () => {
            await featureNative.php?.applyDue?.(() => {});
            await hostFeatures?.refreshToolchain(langsOf(await featureNative.older?.tidy() ?? []));
            // Composer after the PHP it runs on: the first one, or a newer one (Tynn #1396).
            if ((await featureNative.composer?.pass?.())?.changed) await hostFeatures?.refreshComposer();
        })().catch((error: unknown) => { say(`toolchain pass: ${error instanceof Error ? error.message : String(error)}`); });
    };
    // GENIE_PHP_PATCH_FIRST_MS: a test row photographs the panel BEFORE the pass (php-live-shots); default a minute.
    const phpPatchFirst = setTimeout(() => { void phpPatchPass(); }, Number(process.env.GENIE_PHP_PATCH_FIRST_MS) > 0 ? Number(process.env.GENIE_PHP_PATCH_FIRST_MS) : 60_000);
    phpPatchFirst.unref();
    const phpPatchEvery = setInterval(() => { void phpPatchPass(); }, 6 * 3_600_000);
    phpPatchEvery.unref();
    // A WORKSPACE'S STORAGE (Tynn #697): measured off this thread (main/dir-size.ts), pushed when done; every Move, Restore
    // and Empty re-validated by the host module and followed by a fresh measure, so the tab shows what is on disk now.
    // A Move or Empty runs on its own with its progress in the view, ends with a result naming each failure, and every
    // step is a line in this log (Tynn #947: main/storage-feature-port.ts).
    const storageRoot = (id: string): string => {
        const w = hostRegistry.workspace(id);
        if (!w || w.asleep === true) throw new Error('That workspace is not open on this machine.');
        return w.path;
    };
    const chatFilesOf = async (id: string): Promise<ChatFile[]> => {
        const out: ChatFile[] = [];
        for (const a of hostRegistry.listAgents().filter(agent => agent.workspaceId === id)) {
            for (const f of await threadAttachmentFiles(sessionsDir(home), a.id)) out.push({ agentId: a.id, agentName: a.name, attachmentId: f.id, path: f.path, bytes: f.bytes });
        }
        return out;
    };
    // WHAT IS WORKING WHERE (Tynn #946): a worktree a terminal, a running process or a running agent is in is never offered.
    const storageInUse = (): InUseFolder[] => [
        ...terminalHost.list().flatMap(t => (t.cwd ? [{ path: t.cwd, by: `a terminal (${basename(t.shell)})` }] : [])),
        ...processSupervisor.list().filter(p => p.state === 'running' || p.state === 'restarting')
            .flatMap(p => { const cwd = processSupervisor.cwd(p.id); return cwd ? [{ path: cwd, by: `the process ${p.name}` }] : []; }),
        ...hostRegistry.listAgents().filter(a => host.probe(a.id)?.running === true)
            .flatMap(a => { const w = hostRegistry.workspace(a.workspaceId); return w ? [{ path: w.path, by: `the agent ${a.name}` }] : []; }),
    ];
    const storagePort: NonNullable<MachineFeaturePorts['storage']> = storageFeaturePort({
        storage: new WorkspaceStorage(), root: storageRoot, chatFiles: chatFilesOf, inUse: storageInUse, changed: () => featureChanged(), log: say,
    });
    const installedParts = updatesFromLauncher && parseTrackBuild(hostAppVersion) !== null
        ? new InstalledParts(hostAppVersion, (method, args) => callLauncher({ ...launcherForUpdates, timeoutMs: 5_000 }, method, args ?? []), featureChanged) : null;
    readInstalledParts = () => { void installedParts?.read(); };
    readInstalledParts();
    const featureEffects: MachineFeaturePorts = {
        storage: storagePort,
        kept,
        tynnAccount: {
            status: () => featureTynn.dump().status, host: () => featureTynn.dump().host,
            unreachableThrough: () => featureTynn.dump().unreachableThrough, ended: () => featureTynn.dump().ended, onChange: listener => featureTynn.onEvent(listener),
            startSignIn: async () => (await tynnOpening).startSignIn(),
            signIn: async code => (await tynnOpening).signIn(code), signOut: async () => (await tynnOpening).signOut(),
        },
        githubAccount: {
            view: () => featureGithub.dump().view ?? signedOutGithubView(null),
            startSignIn: async () => (await githubOpening).startSignIn(null),
            cancelSignIn: () => { void githubOpening.then(account => account.cancelSignIn()).catch(say); },
            signOut: async () => (await githubOpening).signOut(), refresh: async () => (await githubOpening).refresh(),
            openPage: async () => { throw new Error('this action needs its caller’s own admitted local window'); },
            onChange: listener => featureGithub.onEvent(listener),
        },
        keyring: { view: () => featureKeyring.dump().view, notice: () => featureKeyring.dump().notice ?? null,
            // Only its install waits for the system's package manager.
            fix: async (elevate) => { await featureKeyring.call('fix', [elevate && ((batch: Parameters<typeof elevate>[0]) => toolLanes.run({ lanes: [PACKAGES], says: 'the install of the keyring', run: () => elevate(batch) }))]); }, cancel: async () => { await featureKeyring.call('cancel', []); } },
        issueWatch: () => featureIssueWatch.panels(hostRegistry.listWorkspaces(), workspaceTynnProject, Date.now()),
        issueWatchRefresh: id => issueWatch.call('refresh', [id]), issueWatchSetRepo: (id, owner, repo, change) => issueWatch.call('setRepo', [id, owner, repo, change]),
        toolchain: featureNative,
        tailscale: { status: () => tailscaleNow.status(), up: () => tailscaleNow.up(), install: () => tailscaleNow.install(), refresh: () => tailscaleNow.look() },
        ...(process.platform === 'win32' ? { firewall: { rule: () => featureFirewallReader.rule(), refresh: () => featureFirewallReader.refresh(),
            reread: () => featureFirewallReader.reread(), allow: () => ensureFirewallRule(REMOTE_PORT), remove: () => removeFirewallRule() } } : {}),
        genieMcp: { retry: () => { mcp?.retry(); } },
        remoteAccess: { apply: () => remoteSwitch.apply(), restart: () => remoteSwitch.restart() },
        tynnWorkstation: () => { const view = relayHostService.status(); return view.workstation?.registered ? { ...view.workstation, relay: view.relay } : view.workstation; },
        appVersion: () => hostAppVersion,
        whatsNew: shown => whatsNewFor(hostAppVersion, String(settings.get('whats_new_seen_version') ?? ''), RELEASE_NOTES, shown),
        // Under the launcher each part has a build and notes of its own (Tynn #1075).
        ...(installedParts ? {
            whatsNew: (shown: boolean) => { const { builds, read } = installedParts.now(); return shown || read ? whatsNewOfParts(builds, String(settings.get('whats_new_seen_version') ?? ''), PART_NOTES, shown) : null; },
            whatsNewAsked: readInstalledParts,
            whatsNewSeen: (shown) => seenWith(String(settings.get('whats_new_seen_version') ?? ''), shown ?? installedParts.now().builds),
        } : {}),
    };
    const machineEvents = (listener: () => void) => {
        featureChanges.add(listener);
        const offs = [featureTynn.onEvent(listener), featureGithub.onEvent(listener), featureKeyring.onEvent(listener),
            pluginsService.onEvent(listener), catalogService.onEvent(listener), remoteAccessHost.onChange(listener),
            own.attention.onChange(listener), limitNotices.onChange(listener), accountStays.onChange(listener), kept.onNotice(listener), playwrightInstaller.onChange(listener), phpPatchNotices.onChange(listener), deployWatch.onChange(listener), notStarted.onChange(listener), terminalAsks.onChange(listener), own.inbox.onLost(listener), securityNotices.onChange(listener), tynnApprovals.onChange(listener), complianceHeld.onChange(listener), councilNotices.onChange(listener), deployment.onChange(listener), stalledTurns.onChange(listener), attachHost.onChange(listener), approvals.onChange(listener), stores.onEvent(listener)];
        return () => { featureChanges.delete(listener); for (const off of offs) off(); };
    };
    hostFeatures = new HostFeatures({ lifecycleLog, atWorkChanged: (list) => { browserService.opening(openedYours(hostingStack?.sites.list() ?? [], list)); }, signIn: (provider, context) => signIns.loginFor(provider, context), elevation: hostElevation, slowPart: { ms: 1_000, log: (part, ms) => lifecycleLog(`features slow part=${part} ms=${ms}`) }, settings, knowledge: own.knowledge, inbox: own.inbox, attention: own.attention, flows: hostFlows,
        roster: () => hostRegistry.listAgents(), workspaceSlugs: () => hostRegistry.workspaceSlugs(), resolveAddress: address => resolveOnRoster(address, hostRegistry.listAgents(), hostRegistry.workspaceSlugs()),
        mailRefusal: address => hostRegistry.mailRefusal(address), personWrites, workspaceIds: () => hostRegistry.listWorkspaces().map(w => w.id),
        runFlow: id => hostFlows.runNow(id), stopFlow: id => hostFlows.stopRun(id), resumeAgentLimit: id => { const record = hostRegistry.find(id); if (record) host.resumeLimit(record.provider, host.probe(id as AgentId)?.account?.id); }, refreshPlugins: async () => { await pluginsService.call('refresh', []); }, applyRemote: () => remoteSwitch.apply(),
        // THE SIDEBAR INBOX IS GENIE MAIL (Tynn #1135): the `mail` tool's own port — the shared Mailpit, every workspace's inboxes.
        ...(hostingStack?.mail ? { mail: personMailPort(hostingStack.mail, () => hostRegistry.listWorkspaces().map((w) => ({ id: w.id, name: workspaceNameFor(w.path) })), hostingStack.mailSetup,
            pictureFetch({ proxyRoutes: url => (proxyMemoryNow?.routesFor(url) ?? [{ kind: 'direct' }]) }), settingsMailKeep(settings)) } : {}),
        ...(hostingStack ? { hosting: { api: hostingStack, supervisor: processSupervisor, processes: hostBook,
            processScheduler: { runNow: id => hostBook.runNow(id) }, workspaceVisible: id => !hiddenWorkspaces().includes(id) } } : {}),
        machine: {
            services: { remote: remoteAccessHost.remote, pairing: remoteAccessHost.pairing, pluginsDir: join(home, 'plugins'),
                catalogDefinitions: () => catalogService.snapshot().definitions,
                plugins: { list: () => pluginsService.dump().entries, setEnabled: async (id, enabled) => await pluginsService.call('setEnabled', [id, enabled]) as boolean,
                    setNetworkAllowed: async (id, enabled) => await pluginsService.call('setNetworkAllowed', [id, enabled]) as boolean },
                workspaceTrust: { trust: async id => { if (!hostingStack) throw new Error('workspace trust is not ready'); return hostingStack.trust.trust(id); },
                    untrust: async id => { if (!hostingStack) throw new Error('workspace trust is not ready'); return hostingStack.trust.untrust(id); } },
                integrations: () => { const status = mcp?.status(); return { mcp: { url: status?.endpoint?.url ?? null, verified: status?.verified ?? null, tools: status?.tools ?? [], problem: mcp?.wait()?.problem ?? null }, agentFiles: featureFilesHealth.list() }; },
                syncAgentDocs: featureFiles.syncAgentDocs, syncConfig: featureConfig,
            }, effects: featureEffects, onChange: machineEvents,
            effectsFor: context => { const ui = featureCallers.presentation(context); return { ...featureEffects,
                tynnAccount: { ...featureEffects.tynnAccount!, startSignIn: async () => { const answer = await (await tynnOpening).startSignIn(); if (ui?.openExternal) await ui.openExternal(answer.url); return answer; },
                    signIn: async code => { const answer = await (await tynnOpening).signIn(code); void addAgain.signedIn(answer, context); return answer; } },
                githubAccount: { ...featureEffects.githubAccount!, startSignIn: async () => (await githubOpening).startSignIn(ui?.openExternal ?? null) },
                tailscale: { ...featureEffects.tailscale!, up: async () => { const answer = await featureEffects.tailscale!.up(); if (answer.authUrl) { if (!ui?.openExternal) throw new Error('Tailscale needs a sign-in; open Genie on this machine and Connect there'); await ui.openExternal(answer.authUrl); } return answer; } },
            }; },
        },
        presentation: context => { const ui = featureCallers.presentation(context); return ui ? { ...ui,
            githubOpen: async target => (await githubOpening).openPage(target, async url => { if (!ui.openExternal) throw new Error('this window cannot open GitHub'); await ui.openExternal(url); }),
            tailscaleInstall: async () => { const answer = await featureEffects.tailscale!.install(); if (answer.url) { if (!ui.openExternal) throw new Error('this window cannot open the installer page'); await ui.openExternal(answer.url); } return answer; },
        } : null; },
        system: { safeMode: { leave: async () => { safeMode.leave(); return { ok: true }; } }, hangNotice: {
            dismiss: async () => { crashState.dismiss(); return { ok: true }; }, stopAll: async () => { await host.stopAll(); return { ok: true }; } } },
        deck: { attention: own.attention, approvals, inbox: own.inbox, deckItems: featureDeckItems, tynnApprovals, complianceDoor, councilNotices, deployments: deployment.deck,
            limitNotices,
            accountStays,
            agentWider: async (id, choice, token) => { const agent = hostRegistry.find(id); return agent ? settingsQueue.decide(agent, choice, token) : { ok: false, reason: 'That agent is no longer here.' }; },
            attach: attachHost,
            playwrightNotices: { retry: (id) => playwrightInstaller.retry(id), dismiss: (id) => playwrightInstaller.dismiss(id) },
            notStarted,
            terminalAsks,
            deployNotices: deployWatch,
            cutMoves: { answerCut: (id, answer) => workspaceMoves.answerCut(id, answer), dismissTold: (id) => workspaceMoves.dismissTold(id) },
            phpPatchNotices: { dismiss: (id) => phpPatchNotices.dismiss(id), installRuntime: (id) => phpPatchNotices.installRuntime(id, { runtime: (version) => featureNative.php!.installVcRuntime!(version), pass: phpPatchPass }) },
            securityNotices: { dismiss: (id) => securityNotices.dismiss(id) },
            hostErrors,
            saveChat: (agentId) => host.saveChat(agentId as AgentId),
            deferDiskNotice: () => kept.notNow(),
            mailLost: { kept: () => own.inbox.lost()?.kept ?? null, dismiss: () => own.inbox.dismissLost() },
            pairedDevices: { readAgain: () => remoteAccessHost.remote.readDevicesAgain(), dismissLost: () => remoteAccessHost.remote.dismissDevicesLost() },
            openMail: (empty) => (empty ? own.inbox.startEmpty() : own.inbox.openNow()),
            // A stalled turn's Stop / Restart / Dismiss (Tynn #855): on this host's session host; Restart is the one Restart.
            stalledTurns: { act: async (agentId, action) => {
                if (!stalledTurns.has(agentId)) return false;
                if (action === 'stop') comesBack.stopForPerson(agentId as AgentId);
                if (action === 'restart') {
                    if (!phoneApi) throw new Error('Genie’s agents are still starting; try again in a moment');
                    const restarted = await phoneApi.invoke('agents.restart', [agentId, 'graceful']) as { ok: boolean; reason?: string } | null;
                    if (restarted && restarted.ok === false) throw new Error(restarted.reason ?? 'the restart was refused');
                }
                stalledTurns.clear(agentId);
                return true;
            } },
            deliverToAgent: (id, text) => host.deliver(id as AgentId, text, 'you'),
            ...(hostingStack ? { trustCertificate: () => hostingStack.trustCertificate(), deferTrustCertificate: () => hostingStack.deferTrustCertificate(), syncHosts: () => hostingStack.syncHosts(), deferHosts: () => hostingStack.deferHosts() } : {}),
        },
    });
    // A tool newly under its security floor is an Activity row, recorded the moment the reading is taken (Tynn #1139).
    hostFeatures.onToolStatuses((tools) => activityRecorder.toolchain(tools));
    // A shell sees the workspace's service variables and Genie's MCP endpoint: an agent's, and the person's (Tynn #898).
    const shellEnv = (workspaceId: string): Record<string, string> => {
        const endpoint = mcp?.endpoint() ?? null;
        return { ...engine.serviceEnvFor(workspaceId), ...playwrightHost.envFor(workspaceId), ...(endpoint ? { GENIE_MCP_URL: endpoint.url, GENIE_MCP_TOKEN: endpoint.token } : {}) };
    };
    /*
     * THE ONE-TIME MOVE, ON THIS HOST'S SIDE (Tynn #959, 2g-3b; host-legacy-adopt.ts): the same book an older Genie's window
     * wrote, this host's keychain. Something moved, or Genie 1's record came: this host reads its accounts again, registers
     * the workstation with that record, and brings its agents back to Tynn, by itself.
     */
    // THE VIEW GENIE-HOST'S MCP SERVER READS (Tynn #1044): its own workspaces' names (project.json), again on each registry
    // write, and whether the person is at the computer, which only the window can say (window.view).
    const hostView = hostWindowView({
        workspaces: () => hostRegistry.listWorkspaces(),
        nameOf: workspaceNameFor,
        setView: (view) => mcp?.setView(view),
        onRegistryWritten: (listener) => stores.onEvent((event) => { if (event.store === 'registry') listener(); }),
    });
    const legacyAdopt = hostLegacyAdopt({
        vault: hostVault(keychain),
        book: fileMigrationBook(join(home, 'keychain-migration.json'), { log: (line) => { say(line); lifecycleLog(line); } }),
        log: (line) => { say(line); lifecycleLog(line); },
        moved: ({ secretsMoved, genie1Identity }) => {
            if (secretsMoved) void githubOpening.then((account) => account.reload()).catch(() => {});
            void tynnOpening.then((account) => (secretsMoved ? account.reload() : undefined)).catch(() => {}).finally(() => {
                void relayHostService.register(genie1Identity).catch(() => {});
                if (secretsMoved) void tynnRecovery?.recover({ secretsMoved: true });
            });
        },
    });
    /*
     * MOVE WORKSPACE (Tynn #1133): a whole workspace to a new folder or disk, on this host (main/workspace-move-host.ts says
     * the order). Its agents drain as a CLI update drains them (a thumbsUp "shutdown" ends the wait early), the workspace
     * hibernates for the copy, and wakes in the new folder; its kept processes that were running start again there.
     * The follow-ups (Tynn #1140): its terminals reopen in the carried folder (in the same tab cells), Claude Code's folder
     * trust is carried, a move on the same disk is a rename, and a move can be cancelled while it drains, copies or checks.
     */
    const moveTerminals: MoveTerminalPorts = {
        list: () => terminalHost.list(),
        open: (options) => terminalHost.openReady(options),
        // As a new one of its kind gets: a person's shell what the window's terminals.open gives, an agent's what manageTerminals gives.
        envFor: (workspaceId, personal) => (personal ? engine.serviceEnvFor(workspaceId) : shellEnv(workspaceId)),
        tabs: {
            read: (workspaceId) => { const raw = settings.snapshotFor(workspaceId)['workspace_tabs']; return typeof raw === 'string' ? raw : null; },
            write: async (workspaceId, raw) => { await settings.setFor(workspaceId, 'workspace_tabs', raw); },
        },
    };
    // A test row slows the copy so it can press Cancel in the middle of it (scripts/move-workspace-cdp.mjs); bounded, off by default.
    const moveFileDelay = Math.min(5_000, Math.max(0, Number(process.env.GENIE_MOVE_FILE_DELAY_MS) || 0));
    const workspaceMoves: WorkspaceMoves = new WorkspaceMoves({
        refusal: () => movesOver.refusal(),
        safeMode: safeNow,
        records: new MoveRecords(join(runtime, 'workspace-moves.json'), (line) => { say(line); lifecycleLog(line); }),
        registry: {
            workspace: (id) => { const w = hostRegistry.workspaceStates().find((x) => x.id === id); return w ? { id: w.id, path: w.path, asleep: w.asleep === true } : null; },
            list: () => hostRegistry.workspaceStates().map((w) => ({ id: w.id, path: w.path })),
            // Through the host's store: its own model (hostRegistry, which phoneCwd reads) re-reads before this resolves.
            setWorkspacePath: (id, path) => phoneRegistry.setWorkspacePath(id, path),
        },
        agents: {
            list: (workspaceId) => hostRegistry.listAgents().filter((a) => a.workspaceId === workspaceId).map((a) => {
                const session = host.probe(a.id);
                return { id: a.id, name: a.name, running: session?.running === true, inTurn: session?.inTurn === true };
            }),
            waitForSafe: async (ids, signal) => {
                const scoped = new AgentShutdownDrain({
                    agents: () => hostRegistry.listAgents().filter((a) => ids.includes(a.id)).map(({ id, name }) => {
                        const session = host.probe(id as AgentId);
                        return { id, name, running: session?.running === true, inTurn: session?.inTurn === true };
                    }),
                    notify: (id) => { host.handOff(id as AgentId, 'Genie is about to move this workspace to a new folder. Finish your current turn at a safe point; do not start new work. If you are ready sooner, call thumbsUp with reason "shutdown". Genie waits up to 120 seconds, then stops this session, moves the workspace and starts it again on this conversation in the new folder.', 'genie', { retold: true }); },
                });
                cliDrains.add(scoped);
                // A Cancel (Tynn #1143) ends the wait at once; force() before begin() makes begin() end at once too.
                const onCancel = () => { scoped.force(); };
                signal?.addEventListener('abort', onCancel, { once: true });
                if (signal?.aborted) scoped.force();
                try {
                    const outcome = await scoped.begin('upgrade', () => {});
                    return { interrupted: outcome.interrupted.map((a) => a.id) };
                } finally {
                    signal?.removeEventListener('abort', onCancel);
                    cliDrains.delete(scoped);
                }
            },
            ...stopToStartAgain(host, async (id, resume) => {
                const record = hostRegistry.find(id);
                if (!record) return { ok: false, reason: 'it is no longer registered here, or its workspace is asleep' };
                const started = await startAgent(record, phoneCwd(record), { why: 'workspace-move' });
                if (!started.ok) return started;
                const move = workspaceMoves.status(record.workspaceId);
                const text = !resume ? undefined
                    : move && move.phase === 'restarting' ? resumeAfterMove(move.source, move.target)
                        : resumeAfterMoveRolledBack(phoneCwd(record));
                await host.deliverOwed(record.id, text ? { text, by: 'genie' } : undefined);
                return { ok: true };
            }),
        },
        runtime: {
            stop: async (workspaceId) => {
                // What ran, read before the hibernation stops it: a kept process the person wanted and the supervisor runs.
                const live = new Set(processSupervisor.list(workspaceId).filter((p) => p.state === 'running' || p.state === 'restarting').map((p) => p.id));
                const processes = (processBookNow?.kept() ?? []).filter((p) => p.workspaceId === workspaceId && !p.schedule && live.has(p.id)).map((p) => p.id);
                if (!phoneApi) throw new Error('Genie is still starting; try again in a moment');
                // The terminals the hibernation is about to close, and how each was opened (Tynn #1140).
                const terminals = holdTerminals(moveTerminals, workspaceId);
                const slept = await phoneApi.invoke('workspaces.hibernate', [workspaceId]) as { ok: boolean; reason?: string } | null;
                if (!slept?.ok) throw new Error(slept?.reason ?? 'the workspace did not hibernate');
                return { processes, terminals };
            },
            resume: async (workspaceId, held, where) => {
                const notes: string[] = [];
                if (!phoneApi) throw new Error('Genie is still starting');
                const woke = await phoneApi.invoke('workspaces.wake', [workspaceId]) as { ok: boolean; reason?: string; services?: { failed?: { id: string; reason: string }[] } } | null;
                if (!woke?.ok) throw new Error(woke?.reason ?? 'the workspace did not wake');
                for (const f of woke.services?.failed ?? []) notes.push(`Service ${f.id} did not start again: ${f.reason}`);
                for (const id of held.processes) {
                    try { await processBookNow?.start(id); } catch (error) { notes.push(`Process ${id} did not start again: ${error instanceof Error ? error.message : String(error)}`); }
                }
                const moveLog = (line: string) => { say(`workspace move ${workspaceId}: ${line}`); lifecycleLog(`workspace move ${workspaceId}: ${line}`); };
                notes.push(...await reopenHeldTerminals(moveTerminals, workspaceId, held.terminals ?? [], { from: where.from, to: where.to, caseInsensitive: process.platform === 'win32', log: moveLog }));
                return notes;
            },
            rebase: async (workspaceId, from, to) => { await processBookNow?.rebaseWorkspace(workspaceId, from, to); },
        },
        disk: nodeMoveDisk(moveFileDelay > 0 ? { beforeFile: () => new Promise<void>((r) => setTimeout(r, moveFileDelay)) } : {}),
        fixups: {
            // Each step's undo is kept as it lands, so a failure part-way undoes what the steps before it did.
            apply: async ({ workspaceId, source, target, manifest, method }) => {
                const ci = process.platform === 'win32';
                const undo: Undo[] = [];
                const notes: string[] = [];
                const step = async (run: () => Promise<{ notes: readonly string[]; undo: readonly Undo[] }>): Promise<void> => {
                    try {
                        const r = await run();
                        undo.push(...r.undo);
                        notes.push(...r.notes);
                    } catch (error) {
                        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { undo: [...undo, ...((error as { undo?: readonly Undo[] }).undo ?? [])] });
                    }
                };
                // A rename moved every link unchanged: the ones that named the old folder are pointed at the new one.
                if (method === 'rename') await step(() => relinkInside({ target, from: source, to: target, caseInsensitive: ci }));
                const itsYes = <T>(run: () => Promise<T>): Promise<T> => hostingStack?.trust.whileMoved?.(workspaceId, target, run) ?? run();
                await step(() => itsYes(() => fixGitPaths({ target, from: source, to: target, gitMarkers: manifest.gitMarkers, caseInsensitive: ci, undoInside: method === 'rename', git: async (args, cwd) => { await gitRun(cwd, args); } })));
                const accountDirs = accounts.list().filter((a) => a.provider === 'claude' && typeof a.configDir === 'string').map((a) => a.configDir as string);
                const legacyHome = legacyProviderHomes().claude;
                await step(() => carryClaudeSessions({ stores: claudeStores({ legacyHome, accountDirs }), from: source, to: target, caseInsensitive: ci }));
                // Its folder trust, only while none of its Claude agents runs (the drain stopped them).
                await step(() => carryClaudeTrust({
                    files: claudeConfigFiles({ home: userHome(), legacyHome, accountDirs }), from: source, to: target, caseInsensitive: ci,
                    idle: () => !hostRegistry.listAgents().some((a) => a.workspaceId === workspaceId && a.provider === 'claude' && host.probe(a.id)?.running === true),
                }));
                return { notes, undo };
            },
        },
        caseInsensitive: process.platform === 'win32',
        log: (line) => { say(line); lifecycleLog(line); },
    });
    workspaceMoves.onChange(() => { phoneTouch(); movesOver.changed(); });
    // One that waits for a disk goes on when that is there again.
    setInterval(() => { void workspaceMoves.lookAgain(); }, 30_000).unref();
    // Its notice (Tynn #1778): the same way a phone and a window hear of any other.
    workspaceMoves.onCut(() => { phoneTouch(); pokeSummary(); });
    workspaceMoves.onRunning(() => { movesOver.changed(); pokeSummary(); });
    movesNow = workspaceMoves;
    phoneApi = hostAloneApi({
        hostName: hostname(),
        features: hostFeatures,
        registry: phoneRegistry,
        agentGone: (id) => hostRegistry.goneForGood(id),
        engine: () => host,
        cwdFor: phoneCwd,
        // A changed agent setting is one line of this host's lifecycle log (Tynn #1053).
        lifecycleLog,
        // AN AGENT'S TYNN KEY THAT NO LONGER WORKS (Tynn #1289): said on its page, and made new by the click there alone.
        tynnKeyState: (id) => agentKeys.keyState(id),
        renewTynnKey: renewKey,
        // MOUNTED AND UNMOUNTED (Tynn #1016): one click gets the agent's key, one takes back exactly that key.
        inTynn: {
            mount: async (agent) => {
                const missing = await agentKeys.mount(agent);
                lifecycleLog(`agent mounted agent=${agent.id} tynn=${missing === null ? 'ready' : 'waits'}`);
                return missing;
            },
            leave: (ids) => agentKeys.leave(ids),
            hasKey: (id) => agentKeys.hasKey(id),
            bound: async (id) => { const agent = phoneRegistry.find(id as AgentId); return agent ? ((await agentKeys.bindings(agent)) ?? []).map((b) => b.remoteId) : []; },
        },
        // THE MCP SERVERS ITS APPS SERVE (Tynn #1033): asked of the sites that are up and the background processes that run.
        ...(hostingStack ? { appMcp: {
            sites: appSites,
            look: (record: AgentRecord) => lookForAppMcp(record, {
                sites: appSites,
                routes: () => hostingStack.sites.routes(),
                processes: (workspaceId) => appProcesses((p) => p.workspaceId === workspaceId),
                elsewhere: (workspaceId) => appProcesses((p) => p.workspaceId !== workspaceId),
                trusted: (workspaceId) => !hostUntrustedNow({ workspaceId }),
            }),
        } } : {}),
        archive,
        // WHERE AN AGENT'S SETTINGS STAND WITH TYNN (Tynn #1005), and the click that settles a difference.
        startSession: startAgent,
        stopForPerson: (id) => comesBack.stopForPerson(id),
        tynnSync: { view: settingsQueue.view, resolve: settingsQueue.resolve, decide: settingsQueue.decide, startAnew: settingsQueue.startAnew, serve: (put) => { putOnAgent = put; } },
        withConfig,
        // The sign-ins (Tynn #896): the provider's own login, started here for the caller, whose window shows it.
        signIns,
        // A PROVIDER'S PROGRAM (Tynn #577; #897 2c-3): the .exe the owner picked on this host's disk, from any of their
        // windows, written to this host's own choice file (the one its agents start from); the provider is read again.
        // The throwaway shell (Tynn #897, 2c-4): a workspace's with its shell environment, or Genie's own in the home folder.
        scratchTerminals: { open: (workspaceId, context) => scratchTerminalFor({ scratch: hostScratchTerminals, home: userHome(), workspace: (id) => hostRegistry.workspace(id) ?? null, envFor: shellEnv }, workspaceId, context) },
        // THE QUESTION WINDOW'S DRAWER AND GALLERY (Tynn #912, 2f-1): a question's named files and ArtBoard visuals, looked up
        // in this host's own Deck and read from the question's workspace, for every client.
        questions: hostQuestionReads({ deck: featureDeckItems, workspacePath: (id) => hostRegistry.workspace(id)?.path ?? null }),
        // OPEN WITH / SHOW IN FILE MANAGER for a client on another machine (Tynn #912, 2f-1): confined here, then done on this
        // machine's screen by a Genie window here (the window op, like the trash). This machine's own window does it itself.
        hostShell: hostShellFor({ absolute: (ws, path) => phoneFiles.absolute(ws, path), windowOp: (op, args) => (engineRef ? engineRef.windowOp(null, op, args) : Promise.reject(new Error('Genie is still starting; try again in a moment'))), hostName: () => hostname() }),
        // A remote window's transport to another machine, owned by its connection (Tynn #941, 2f-2).
        deviceLinkProtocol: deviceProtocol,
        // This host's settings, what it runs and who is at it are said by hostRemoteApi from the host's start (P6-3), not
        // here: a change would be said twice.
        // This host's registry, read and written by this machine's window registry over the protocol (Tynn #1007, 2g-4e):
        // the same store calls the engine link carried, which keep the host's model following and its writes in order.
        registryFiles: registryAnswers.files,
        // WHAT A WINDOW'S PASSES PUT INTO A project.json (Tynn #1370): this process is the only one that writes it.
        projectJson: {
            color: async (id, color) => { const w = hostRegistry.workspace(id); return w ? workspaceColors.keep(w.path, color) : { ok: false, reason: 'name a workspace' }; },
            agentSettings: async (id) => {
                const w = hostRegistry.workspaceStates().find((x) => x.id === id);
                return w && w.asleep !== true ? settingsMoves.move(w) : { ok: false, reason: 'name a workspace' };
            },
        },
        // WHAT AN OLDER GENIE SEALED (Tynn #959, 2g-3b): the window unseals it, this host keeps it in its own keychain and book.
        legacySecrets: legacyAdopt,
        // A window-run tool's approval, from this queue, tied to the agent's real call (Tynn #1006, 2g-4b2).
        // Whether the person is at this machine, said by its window; the workspaces' names are this host's own (Tynn #1044).
        windowView: hostView,
        approvalsGate: (caller, action, detail, forwardedCallId) => approvals.gate(caller, action, detail, forwardedCallId ? forwardedCalls.get(forwardedCallId) : undefined),
        tynnRecheck: recheckTynn,
        providerPrograms: hostProviderPrograms({
            file: () => providerChoiceFile(),
            refresh: (provider) => { void providerHealth.refresh(provider); },
        }),
        // THE CRASH REPORT (Tynn #386 part 4; #897 2c-2), for every client of the owner's: built from this host's own safe
        // mode, crash state, registry and workstation identity. Nothing is sent until the person presses Send.
        crashReports: crashReportHost({
            view: () => safeMode.view(),
            record: () => crashState.view().record ?? null,
            notice: () => crashState.view().notice ?? null,
            agents: () => hostRegistry.listAgents().map((a) => ({ id: a.id, name: a.name, provider: a.provider })),
            workspaceNames: () => [...hostRegistry.listWorkspaces().flatMap((w) => [w.id, basename(w.path)]), ...hostRegistry.workspaceSlugs().values()],
            genieVersion: build,
            os: process.platform,
            arch: process.arch,
            tynnHost: TYNN_HOST,
            identity: async () => workstationService.identity(TYNN_HOST),
            authHeader: () => workstationService.authHeader(TYNN_HOST),
            onRemoved: (id) => { void relayHostService.removed(id); },
            // This machine's network (its roots and proxies), as the relay's calls to Tynn go.
            fetch: (url, init) => relayFetch(url, init),
        }),
        // ANY FILE IN A MESSAGE (Tynn #829), with no window connected: saved into the agent's workspace on this host.
        saveUploads: (record, files) => saveChatUploads({ workspace: uploadWorkspaceOf(hostRegistry.workspace(record.workspaceId), hostUntrustedNow(record)), files, now: new Date() }),
        chatNotice: (id, words, switchedOff) => { host.chatNotice(id, words, switchedOff); },
        codexEntries: {
            switchOff: async (record, agreed) => { const place = codexPlaceOf(record); return place === null ? { ok: false, reason: 'This agent’s workspace is not on this computer.' } : codexOff.switchOff(place, agreed).finally(() => codexFileChanged(record)); },
            putBack: async (record, id) => { const at = hostRegistry.workspace(record.workspaceId)?.path; return at === undefined ? { ok: false, reason: 'This agent’s workspace is not on this computer.' } : codexOff.putBack(record.workspaceId, at, id).finally(() => codexFileChanged(record)); },
        },
        codexSwitchedOff: (record) => { const at = hostRegistry.workspace(record.workspaceId)?.path; return at === undefined ? [] : codexOff.rows(record.workspaceId, at); },
        repairClaudeConfig: (agreed) => repairClaudeConfig(claudeConfigPlace(accountLaunchDir(accounts.activeFor('claude')), userHome()), agreed),
        startRefusal: (r) => startRefusal({ registry: hostRegistry, missing: missingWorkspaces }, r, {
            running: placesTakenFor(r),
            cap: agentCapFrom(settings.snapshotFor(r.workspaceId)),
        }),
        settings,
        workspacesDuring: (work, run) => (hostFeatures ? hostFeatures.during(work, run) : run()),
        workspaceLifecycle: {
            terminals: () => terminalHost,
            supervisor: () => processSupervisor,
            engines: () => hostingStack?.hibernationEngines ?? null,
            reverifyTrust: async (id) => {
                if (!hostingStack) throw new Error('workspace trust is not available yet');
                await hostingStack.trust.refresh(id, 'redock');
            },
            github: () => githubNow,
            tynn: () => tynnAccountNow,
            defaultEnvFile: () => { const v = settings.snapshot().default_env_file; return typeof v === 'string' ? v : ''; },
            stagingDirectory: () => hostScratch.directory(),
            recheckMissing: () => missingWorkspaces.check(),
        },
        colors: workspaceColors,
        cloneOffers: { cloneOffers: (id) => cloneOffersService.call('list', [id]), applyOffer: (id, offerId) => cloneOffersService.call('apply', [id, offerId]) },
        workspaceMove: workspaceMoves,
        workspaceSave: workspaceSaveOps({ fs: nodeEnvelopeFs(), git: nodeSaveGit(), pathOf: (id) => hostRegistry.workspace(id)?.path ?? null, mayReadFolder: (path) => hostRegistry.workspaceStates().find((w) => w.path === path)?.asleep !== true,
            // What a save declares: this workspace's engines, its own settings and its agents' IssueWatch, read when the dialog asks.
            elements: (id) => elementSourcesFor({ services: { list: () => hostingStack?.engines.list() ?? [] }, settings: { workspaceValues: (w) => settings.workspaceValues(w) }, registry: hostRegistry, flows: { list: (w) => flowStoreNow?.list(w) ?? [] }, processes: { kept: () => processBookNow?.kept() ?? [] } }, id) }),
        tynnTab: { board: hostTynnBoard, readPage: readHostTynnPage },
        terminals: terminalHost,
        // Opening a terminal, adding an agent and sending one a file are genie-host's too (Tynn #898 step 2d-2).
        serviceEnvFor: (workspaceId) => engine.serviceEnvFor(workspaceId),
        uploads: uploadSender({ resolve: (to) => resolveOnRoster(to, hostRegistry.listAgents(), hostRegistry.workspaceSlugs()), send: async (input) => { const undo = personWrites(input.to); try { return await own.inbox.send(input); } catch (error) { undo(); throw error; } } }),
        agentCreate: { sacredName: async (workspaceId) => { const projectId = workspaceTynnProject(workspaceId); return projectId === null || !tynnAccountNow ? null : sacredNameOf(await tynnAccountNow.projects(), projectId); } },
        takeOver: (id) => takeOverHost.probe(id),
        headroom: headroomFeed,
        models: providerModels,
        providerInstalled: (provider) => providerHealth.installed(provider),
        providerProblem: (provider) => providerHealth.problem(provider),
        providerAgain: (provider) => providerHealth.again(provider),
        signedIn: (provider) => providerHealth.signedIn(provider),
        providerNow: (provider) => (providerHealth.latest(provider) === null ? 'not-looked' : !providerHealth.installed(provider) ? 'missing' : !providerHealth.signedIn(provider) ? 'signed-out' : 'here'),
        attention: own.attention,
        approvals,
        deckItems: featureDeckItems,
        inbox: own.inbox,
        deliverToAgent: (agentId, text) => host.deliver(agentId as AgentId, text, 'you'),
        files: {
            children: async (workspaceId, dir) => (await phoneFiles.children(workspaceId, dir)) ?? null,
            open: (workspaceId, path) => phoneFiles.open(workspaceId, path),
            readBytes: (workspaceId, path) => phoneFiles.readBytes(workspaceId, path),
            upload: (workspaceId, dir, name, bytes) => phoneFiles.upload(workspaceId, dir, name, bytes),
        },
        // THE LOCAL FAMILIES (Tynn #898 step 2d-3a): the file and Repository panels, drafts, the ArtBoard, the window's own
        // terminals, the Marketplace and the GApp book, from what this host owns.
        local: { ...hostLocalPorts({
            workspaces: () => hostRegistry.listWorkspaces(),
            workspacePath: (id) => hostRegistry.workspace(id)?.path ?? null,
            files: () => phoneFiles,
            plugins: pluginsService,
            sendFromPerson: async (agentId, text) => { await own.inbox.send({ from: HUMAN, to: agentId as AgentId, text }); },
            drafts,
            terminals: () => terminalHost,
            trackCwd: () => settings.snapshot().track_cwd,
            terminalEnv: shellEnv,
            marketplace: () => marketplace ?? null,
            gapps: () => (gappBook ? gappsApi(gappBook, gappAsk, gappPreviews ?? undefined) : null),
            onGappsChanged: (listener) => gappBook?.onChange(listener) ?? (() => {}),
            // Tag release in a linked workspace asks Tynn for the release decision (PM G-4); no account = refused, never ungated.
            tynn: () => hostTynnBoard().catch(() => null),
            // AN APP'S WINDOW (step 2d-4b): opened by the window that asked, in its own process. Anyone else is told where.
            appWindow: async (context, packageId, preview) => {
                const binding = context ? protocolTunnels.bindingOf(context.connectionId) : null;
                if (!binding || !engineRef) throw new Error(APP_WINDOW);
                await engineRef.windowOp(binding.owner, preview ? 'gapps.preview' : 'gapps.open', [packageId]);
            },
            say,
        }),
            // ITS WATCHES (step 2d-3b): the file panel and the live Tynn tab, under genie-host's own owner on its hubs.
            filesWatch: hostFilesWatches.port,
            tynnWatch: hostTynnWatches.port },
        // The update actions and the share links are this host's too (Tynn #898 step 2d-2b): its updater, its Tynn account.
        updates: remoteUpdatesPort(updatesService),
        shares: shareLinksOver({
            request: (path, init) => (tynnAccountNow ? tynnAccountNow.request(path, init) : Promise.reject(new Error('this Genie has no Tynn account'))),
            workstation: () => { const w = relayHostService.status().workstation; return w?.registered ? w.workstationId : null; },
            // Tynn's 404 is worded by whether the sign-in stands (Tynn #963): then nobody is told to sign in.
            stillSignedIn: async () => { await relayHostService.readOwn().catch(() => {}); return relayHostService.answered(); },
            // A revoked link's live guest session is dropped now, not at the next re-check (audit M-c).
            endSessions: async () => { await relayHostService.call('revalidate', []); },
        }),
        // THE OWNER'S OPERATIONS (Tynn #898 step 2d-3b): its app door's keys, its device link's remembered hosts, its Tynn
        // account and its place on the relay. Genie 1's record of this machine is read once a window has said where its database is.
        owner: hostOwnerOps({
            appInbox: {
                door: appInboxDoor,
                enabled: (workspaceId) => settings.snapshotFor(workspaceId).app_inbox !== false,
                workspaceExists: (workspaceId) => !!hostRegistry.workspace(workspaceId),
                restart: {
                    serviceEnvChanged: (workspaceId) => hostingStack?.sites.serviceEnvChanged(workspaceId) ?? [],
                    processes: () => (processBookNow ? { status: (id: string) => processSupervisor.status(id), restart: (id: string) => processBookNow!.restart(id) } : null),
                },
            },
            deviceLink: deviceLinkService,
            tynn: {
                account: () => tynnAccountNow,
                registered: () => { const w = relayHostService.status().workstation; return w?.registered ? w.workstationId : null; },
                stored: async (host) => (await workstationService.identity(host))?.workstationId ?? null,
                v1Settings: () => (v1DatabasePath ? readV1Settings(v1DatabasePath) : null),
            },
        }),
    });
    for (const listener of phoneReady) listener();
    // The tailnet listener starts only now (remote_access on): a phone that connects finds the host's own answers ready.
    void remoteSwitch.apply().catch((error: unknown) => say(`remote: ${error instanceof Error ? error.message : String(error)}`));
    tynnRecovery = hostTynnRecovery({
        watchWake: wallClockJumps,
        names: (asked) => agentKeys.recovery(asked),
        waiting: () => agentKeys.waiting(),
        account: () => hostTynn?.userId() ?? null, recheck: async () => { await hostTynn?.recheck(); },
        host: {
            probe: (id) => host.probe(id), subscribe: (listener) => host.subscribe(listener), notice: (id, text) => host.notice(id, text), stop: (id, how) => host.stop(id, how),
            ended: (id) => host.ended(id), start: startAgent, deliverOwed: (id) => host.deliverOwed(id), againTry: (id) => host.againTry(id),
        },
        record: (id) => phoneRegistry.find(id as AgentId) ?? hostRegistry.find(id),
        cwdFor: (record) => hostRegistry.workspace(record.workspaceId)?.path ?? osaHome,
        log: say,
    });
    // The accounts and services exist: what the keychain no longer holds is said now, and looked at again when a sign-in lands.
    void attachHost.wire({
        managed: managed !== null,
        tynn: () => (tynnAccountNow ? { onRecord: tynnAccountNow.savedUserId() !== null || tynnAccountNow.status().signedIn, signedIn: tynnAccountNow.status().signedIn } : null),
        githubLogin: () => githubAccountNow?.view().user?.login ?? null,
        // The agents of this computer's open workspaces: one that sleeps is looked at when it wakes.
        agentKeys: async () => (await agentKeys.onRecord()).flatMap(({ agentId, publicId }) => {
            const agent = hostRegistry.find(agentId as AgentId);
            return agent ? [{ agentId, publicId, name: agent.name, state: agentKeys.keyState(agentId) }] : [];
        }),
        workstation: async () => ({ id: await workstationService.recorded(TYNN_HOST), secret: `workstation/${TYNN_HOST}` as const }),
        deviceUrls: () => deviceTokenStore(join(runtime, 'device-hosts.json'), keychain).hosts(),
        sites: () => hostingStack?.sites.list().length ?? 0,
        engines: () => hostingStack?.engines.list().length ?? 0,
        tynnWorkstationsUrl: `${TYNN_HOST}/account/workstations`,
        act: {
            tynnSignIn: async () => { await (await tynnOpening).startSignIn(); },
            githubSignIn: async () => { await (await githubOpening).startSignIn(); },
            agentKey: async (id) => {
                const agent = hostRegistry.find(id as AgentId);
                return agent ? renewKey(agent, false) : { ok: false, reason: 'This agent is no longer on this computer.' };
            },
            workstationRegister: () => workstationService.registerAgain(TYNN_HOST),
        },
    });
    // An agent came or went or has another name, or a workspace fell asleep or woke: the agents' keys are counted again (Tynn #1616),
    // and what woke is looked at. The registry is written for much more than that.
    const awake = new Map(hostRegistry.listAgents().map((a) => [a.id, a.name] as const));
    stores.onEvent((event) => {
        if (event.store !== 'registry') return;
        const now = new Map(hostRegistry.listAgents().map((a) => [a.id, a.name] as const)), woke = [...now.keys()].some((id) => !awake.has(id));
        if (!woke && now.size === awake.size && [...now].every(([id, name]) => awake.get(id) === name)) return;
        awake.clear(); for (const [id, name] of now) awake.set(id, name);
        void attachHost.refresh();
        if (woke) void agentKeys.look();
    });
    void githubOpening.then((account) => { account.onChange(() => { void attachHost.refresh(); }); void attachHost.refresh(); }, () => {});
    void keychainOpening.then((opened) => { opened.keychain.onAnswerChange(() => { void attachHost.refresh(); }); }, () => {});
    void tynnOpening.then((account) => {
        account.onChange(() => { void tynnRecovery?.recover().then(() => tynnRecovery?.kick()); });
        // A sign-in landed, or a sign-out: what is missing is looked at again (P7.3).
        account.onChange(() => { void attachHost.refresh(); });
        void attachHost.refresh();
        // Agents may have started while it opened.
        void tynnRecovery?.recover();
        tynnRecovery?.kick();
    }, () => {});
    /** Flows (P3.3d), once — at the first window's v1 import, after the book (the old scheduled tasks move into it). */
    let flowsOpening: Promise<void> | null = null;
    /** The flow store once open (Tynn #756): Save to repo reads it, and a fresh clone's flows are created in it. */
    let flowStoreNow: FlowStore | null = null;
    let processBookNow: ProcessBook | null = null;
    /** The host's clocks, once they exist: stopped first at "Shut down everything" (P5a.3, host-shutdown.ts). */
    const clocks: Array<{ stop(): void }> = [marketplacePlugins];
    clocks.push(deployment);
    deployment.started();
    // This machine slept: Tynn may have changes from the time it was away (Tynn #1277).
    clocks.push({ stop: wallClockJumps(() => { void settingsQueue.look('back'); }) });
    void tynnOpening.then((account) => { clocks.push(startTynnApprovals(tynnApprovals, (listener) => account.onChange(listener))); }, () => {});
    // PROOF-OF-DONE (Tynn #742): this host's key signs for the signed-in Tynn user; a HITL claim waits on the Deck as an approval.
    const podCaller: import('./mcp-tools.js').Caller = { agentId: 'genie-proof-of-done' as AgentId, agentName: 'Genie', workspaceId: '', workspacePath: '' };
    void tynnOpening.then((account) => {
        clocks.push(startProofOfDone({
            file: join(home, 'proof-of-done-notes.json'),
            // The signing key is written only when a new one is made: on a rebuilt machine that is said (P7.3; attach-host.ts).
            keychain: { get: (name) => keychain.get(name), set: async (name, value) => { const kept = await keychain.set(name, value); if (kept.ok) void attachHost.noteProofKeyMade(); return kept; } },
            tynn: { signedIn: () => account.status().signedIn === true, userId: () => account.userId(), credentialId: () => account.credentialId(), request: (path, init) => account.request(path, init) },
            // Its signal withdraws the card when Tynn stops listing the claim as waiting (Tynn #858).
            approve: podApproval(approvals, podCaller),
            workspaces: () => hostRegistry.listWorkspaces().map((w) => ({ id: w.id, path: w.path })),
            label: () => hostname(),
            log: say,
            onAccountChange: (listener) => account.onChange(listener),
        }));
    }, () => {});
    /** The clocks to plan again when the person leaves safe mode — arming what may fire later, and starting nothing now. */
    const planners: Array<{ plan(): void }> = [];
    safeMode.onChange((view) => { if (!view.active) for (const p of planners) p.plan(); });
    const openFlows = (databasePath: string | null): Promise<void> => {
        flowsOpening ??= (async () => {
            const store = await FlowStore.open(home);
            flowStoreNow = store;
            store.setHiddenWorkspaces(hiddenWorkspaces);
            // Genie 1's FLOWS (genie#1204), once, DISARMED — before the scheduler plans, which arms nothing they bring.
            if (databasePath) await runV1FlowImport(store, { database: databasePath, workspaces: hostRegistry.listWorkspaces() }).catch((error: unknown) => say(`v1 flows import failed: ${error instanceof Error ? error.message : String(error)}`));
            // The scheduled tasks earlier betas imported as FLOWS move to the processes they were in Genie 1 — once, by a marker.
            if (processBookNow) await moveScheduledTasksOutOfFlows(store, processBookNow, (id) => hostRegistry.workspace(id)?.path ?? null).catch((error: unknown) => say(`scheduled tasks could not be moved out of Flows: ${error instanceof Error ? error.message : String(error)}`));
            const cwdOf = (r: AgentRecord): string => hostRegistry.workspace(r.workspaceId)?.path ?? osaHome;
            // The session a review is done in (Tynn #514): one at a time in a workspace, gone with its run, and with this host.
            const reviews = new ReviewSessions({
                file: join(home, 'review-sessions.json'), log: say,
                agent: (id) => hostRegistry.find(id as AgentId) ?? null,
                agentsIn: (workspaceId) => hostRegistry.listAgents().filter((a) => a.workspaceId === workspaceId),
                folder: (workspaceId) => hostRegistry.workspace(workspaceId)?.path ?? null,
                trusted: (workspaceId) => hostUnarmedTrust(workspaceId) === 'trusted',
                blocked: (provider) => {
                    const dir = isAcpProvider(provider) ? accounts.activeFor(provider).configDir : undefined;
                    return dir !== undefined && claudeSignIns.busy(dir) ? 'That account is signing in. Try again once the sign-in is over.' : null;
                },
                // In its account's folder as an agent is (Tynn #1378), and that account is read after it.
                run: (provider, read) => cliReadings.run(provider, (reading) => cliReadings.working(provider, () => (isAcpProvider(provider) ? readingFolder(accounts.activeFor(provider)) : undefined), reading, read))
                    .finally(() => { if (provider === 'claude') readAtRest(accounts.activeFor(provider)); }),
                driver: async (record, cwd, id) => {
                    const account = accounts.activeFor(record.provider), read = account.method === 'key' ? await accountKeys.forLaunch(account) : null;
                    if (read?.ok === false) throw new Error(read.reason);
                    return reviewSessionFor(record, cwd, id, account, hostRegistry.listAgents().filter((a) => a.workspaceId === record.workspaceId && a.id !== record.id), read?.key, say);
                },
            });
            void reviews.sweep();
            const engineFlows = startFlowsEngine({
                store,
                now: Date.now,
                asleep: (id) => hostRegistry.workspace(id)?.asleep === true,
                workspacePath: (id) => hostRegistry.workspace(id)?.path ?? null,
                agentHomes,
                sessions: {
                    session: (id) => host.probe(id as AgentId),
                    rows: (id) => host.rowsFor(id as AgentId),
                    // A flow's prompt is work: an agent not running is started for it, under the person's refusals (q_04ce323c).
                    start: async (id) => {
                        const record = hostRegistry.find(id);
                        if (!record) return false;
                        const refusal = (r: AgentRecord) => startRefusal({ registry: hostRegistry, missing: missingWorkspaces }, r, {
                            running: placesTakenFor(r),
                            cap: agentCapFrom(settings.snapshotFor(r.workspaceId)),
                        });
                        return (await startForWork({ probe: (x) => host.probe(x), start: (r, cwd) => startAgent(r, cwd), cwdFor: cwdOf, stoppedByPerson: (x) => stoppedByPerson.has(x), startRefusal: refusal }, record)).ok;
                    },
                    prompt: (id, text, by) => host.prompt(id as AgentId, text, by),
                    // Tynn #826: handed over now (mid-turn where the provider reads it), kept for the next run when nothing can take it.
                    deliver: (id, text, by, replacing) => host.deliverFlowPrompt(id as AgentId, text, by, replacing),
                    isQueued: (id, promptId) => host.isPromptQueued(id as AgentId, promptId),
                    keep: (id, text, by) => host.keepFlowPrompt(id as AgentId, text, by),
                    deliverKept: (id, only) => host.deliverOwed(id as AgentId, undefined, only),
                    subscribe: (listener) => host.subscribe(listener),
                },
                resolve: (text) => resolveOnRoster(text, hostRegistry.listAgents(), hostRegistry.workspaceSlugs()),
                agent: (id) => { const r = hostRegistry.find(id); return r ? { name: r.name, workspaceId: r.workspaceId } : null; },
                supervisor: processSupervisor,
                envFor: (id) => ({ ...playwrightHost.browsersEnv(), ...engine.serviceEnvFor(id) }),
                addKnowledge: async (entry) => ({ id: own.knowledge.add(entry as never).id }),
                attention: own.attention,
                safeMode: safeNow,
                // A workspace not trusted now fires none of its flows (Tynn #364).
                trust: hostTrustState,
                // A Codex agent in a workspace not trusted gets a flow's values with Genie's skill names escaped (genie#1519):
                // the host's own verdict, read where the flows run.
                escapesPromptValues: (address) => {
                    const found = resolveOnRoster(address, hostRegistry.listAgents(), hostRegistry.workspaceSlugs());
                    if (found.kind !== 'one') return false;
                    const agent = hostRegistry.find(found.id);
                    return agent?.provider === 'codex' && hostUntrustedNow(agent);
                },
                // The Flows Genie brings (Tynn #513): their one write is a report through the compliance door, told by the same mail.
                builtins: { report: (workspaceId, given, agentId, settled, check) => compliance.writeReport(workspaceId, given, agentId, settled, check), env: (workspaceId) => councils.env(workspaceId), genieKey: () => mcp?.endpoint()?.token ?? null, answers: complianceAsking, look: (workspaceId) => repoPlaces(hostRegistry.workspace(workspaceId)?.path ?? null), mail: complianceMail, runs: complianceRuns, review: reviews, trust: hostUnarmedTrust },
            });
            // Genie's tools as flow steps: the host's MCP server's own (its native ones in place, the window's forwarded).
            const regs = mcp?.registrations() ?? [];
            if (regs.length > 0) engineFlows.setToolCaller(createFlowToolCaller({ registrations: regs, callers: flowCallers }));
            flowsService.attach({ store, scheduler: engineFlows.scheduler, ...(engineFlows.builtins ? { builtins: engineFlows.builtins } : {}) });
            clocks.push(engineFlows);
            updateHold.join(engineFlows.scheduler);
            planners.push(engineFlows.scheduler);
            // OUTSIDE MAIL STARTS FLOWS (Tynn #1111): a message another workstation's agent sent an agent here (its `origin`) fires
            // the armed `genie/outside_mail` flows that watch the recipient's workspace. Mail from here has no origin and fires none.
            clocks.push({ stop: startFlowsOnOutsideMail({ inbox: own.inbox, agent: (id) => hostRegistry.find(id), scheduler: engineFlows.scheduler }) });
            // A hibernate or a wake changes what may fire: plan again on every registry write.
            let flowVisibility = JSON.stringify(hiddenWorkspaces().sort());
            stores.onEvent((event) => {
                if (event.store !== 'registry') return;
                engineFlows.scheduler.plan();
                const key = JSON.stringify(hiddenWorkspaces().sort());
                if (key === flowVisibility) return;
                flowVisibility = key; store.visibilityChanged();
            });
            lifecycleLog(`flows open: ${store.list().length} flow(s)`);
        })();
        return flowsOpening;
    };
    /** The process book and its scheduler (P3.3c), once, at this host's own boot (Tynn #1044), with Genie 1's database when found. */
    let bookOpening: Promise<void> | null = null;
    const openProcessBook = (databasePath: string | null): Promise<void> => {
        bookOpening ??= (async () => {
            const deps = {
                supervisor: processSupervisor,
                // The workspace's service variables, from this host's own engines (Tynn #1044).
                envFor: (workspaceId: string) => ({ ...playwrightHost.browsersEnv(), ...engine.serviceEnvFor(workspaceId) }),
                // Each kept process's OWN app credential, minted here (P5a.2), window or no window.
                appEnv: (p: { readonly kind: 'process'; readonly id: string; readonly name: string; readonly workspaceId: string }) => appInboxDoor.envFor(p),
                asleep: (workspaceId: string) => hostRegistry.workspace(workspaceId)?.asleep === true,
                // Safe mode: the restore starts no kept process, and no scheduled task is armed.
                safeMode: safeNow,
                // A workspace not trusted now starts none of its kept processes and fires none of its tasks (Tynn #364).
                trust: hostTrustState,
            };
            // Each kept process's output, kept past this Genie (Tynn #860): a row "stopped by restart" still has its log.
            let opened: ProcessBook | null = null;
            const keptLogs = await KeptProcessLogs.open(join(runtime, 'process-logs'), {
                supervisor: processSupervisor,
                owns: (id) => opened?.owns(id) ?? false,
                // Owner-only on Windows too: the credential ACL on the folder, once (process output can hold a secret).
                ...(process.platform === 'win32' ? { restrictDir: (dir: string) => restrictPrivateDirectories([dir]) } : {}),
            });
            const processBook = await ProcessBook.open(home, {
                ...deps,
                logs: keptLogs,
                limit: (workspaceId) => limitOf(settings.snapshotFor(workspaceId), 'processes'),
                ...(databasePath ? { v1: { database: databasePath, workspaces: () => hostRegistry.listWorkspaces(), roster: () => hostRegistry.listAgents() } } : {}),
            });
            opened = processBook;
            // Written before the host goes ("Shut down everything" stops the clocks): the last output is not left pending.
            clocks.push({ stop: () => { void keptLogs.flush(); } });
            // A nudge wakes its agent through the host's one wake, as mail does (the owner's decision, Tynn #860).
            const sessions = { probe: (id: AgentId) => host.probe(id), start: startAgent };
            const nudgeWake = hostAgentWake({ host: sessions, starting: aboutToStart, registry: hostRegistry, settings, osaDir: osaHome, safeMode: safeNow, stoppedByPerson: (id) => stoppedByPerson.has(id) });
            const scheduler = new ProcessScheduler({
                ...deps,
                book: processBook,
                // A nudge reaches its agent by its address, on the host's roster, at its turn's end; a miss says which (Tynn #860).
                nudge: (address, text, from) => nudgeOnRoster({
                    resolve: (a) => resolveOnRoster(a, hostRegistry.listAgents(), hostRegistry.workspaceSlugs()),
                    // An agent whose workspace is hibernated is not on the roster: said as mail says it.
                    unreachable: (a) => hostRegistry.mailRefusal(a),
                    deliver: (id, t, by) => host.deliver(id as AgentId, t, by),
                    wake: nudgeWake, keep: (id, t, by) => host.keepFlowPrompt(id as AgentId, t, by),
                }, address, text, from),
                now: Date.now,
                schedule: (fn, ms) => { const t = setTimeout(fn, Math.min(ms, 2 ** 31 - 1)); return () => clearTimeout(t); },
            });
            scheduler.plan();
            clocks.push(scheduler);
            updateHold.join(scheduler);
            planners.push(scheduler);
            // A workspace hibernated or woken changes what may fire: plan again on every registry write.
            let processVisibility = JSON.stringify(hiddenWorkspaces().sort());
            stores.onEvent((event) => {
                if (event.store !== 'registry') return;
                scheduler.plan();
                const key = JSON.stringify(hiddenWorkspaces().sort());
                if (key === processVisibility) return;
                processVisibility = key; processBook.visibilityChanged();
            });
            processesService.attach({ book: processBook, scheduler, supervisor: processSupervisor });
            processBookNow = processBook;
            mailProcessBook = processBook;
            const restored = processBook.restore();
            // What the launch held for a verdict not read yet starts if it was read meanwhile (Tynn #364).
            for (const w of hostRegistry.listWorkspaces()) processBook.trustMoved(w.id);
            if (safeMode.active()) for (const p of processBook.kept()) if (restored.heldBack.includes(p.id)) safeMode.hold('process', { id: p.id, name: p.name });
            lifecycleLog(`process book open: ${restored.started.length} restored, ${restored.heldBack.length} held back`);
        })();
        return bookOpening;
    };
    // OPENING A FRESH CLONE (Tynn #756, PR9a): a workspace that appears here is restored in order (its settings, its tabs, the trust
    // verdict, its flows DISARMED, its processes STOPPED), in the host that owns the stores. What it did, and what it left waiting
    // for the person's trust, is logged.
    const cloneRestorePortsNow = (): CloneRestorePorts => cloneRestorePorts({
            files: nodeCloneFiles(),
            registry: {
                agentsOf: (id) => hostRegistry.listAgents().filter((a) => a.workspaceId === id),
                chosenDefaultAgentOf: (id) => hostRegistry.chosenDefaultAgentOf(id),
                setDefaultAgent: (id, agentId) => phoneRegistry.setDefaultAgent(id, agentId),
                listWorkspaces: () => hostRegistry.listWorkspaces(),
                setWorkspaceEnvFile: (id, file) => phoneRegistry.setWorkspaceEnvFile(id, file),
                workspaceMcpOff: (id) => hostRegistry.workspaceMcpOff(id),
                setWorkspaceMcpServer: (id, name, on) => phoneRegistry.setWorkspaceMcpServer(id, name, on),
                listAgents: () => hostRegistry.listAgents(),
                workspaceSlugs: () => hostRegistry.workspaceSlugs(),
            },
            settings: { workspaceValues: (id) => settings.workspaceValues(id), setFor: (id, key, value) => settings.setFor(id, key, value), get: (key) => settings.snapshot()[key] },
            flows: async () => { await flowsOpening; return flowStoreNow; },
            processes: async () => { await bookOpening; return processBookNow; },
            // Read then, not the verdict as last kept (Tynn #955): what is being created is itself on the trust list.
            trusted: async (id) => (await hostingStack?.trust.refresh(id).catch(() => null))?.trusted === true,
            siteHosts: (id) => (hostingStack?.sites.list() ?? []).filter((s) => s.workspaceId === id).map((s) => `${s.name}.gen`),
    });
    const restoreWorkspaceClone = (workspaceId: string): void => {
        const workspace = hostRegistry.workspace(workspaceId);
        if (!workspace) return;
        const ports = cloneRestorePortsNow();
        void restoreClone({ id: workspace.id, path: workspace.path }, ports)
            .then((report) => lifecycleLog(`clone ${workspace.id} restored: ${report.order.join(' > ')}${report.skipped.length > 0 ? `; skipped ${report.skipped.map((s) => `${s.step} (${s.reason})`).join(', ')}` : ''}${(report.flows?.waiting.length ?? 0) + (report.processes?.waiting.length ?? 0) > 0 ? '; waiting for the workspace to be trusted' : ''}`))
            .catch((error: unknown) => say(`clone ${workspace.id} could not be restored: ${error instanceof Error ? error.message : String(error)}`));
    };
    /*
     * A CLOUD WORKSTATION HAS THE WORKSPACES ITS OWNER GIVES IT ON TYNN.AI (Tynn #1569). It opens once the contacts have, so after
     * the watch below: what a clone brings (its flows, processes and tabs) is restored as for any other.
     */
    const assignedNow = managed ? startAssignedWorkspaces({
        home, tynnHost: TYNN_HOST, contacts: contactsOpening, registry: phoneRegistry,
        defaultEnvFile: () => { const v = settings.snapshot().default_env_file; return typeof v === 'string' ? v : ''; },
        menu: () => phoneApi, schedule: tynnTimer, log: (line) => { say(line); lifecycleLog(line); },
    }) : null;
    watchNewWorkspaces({ workspaceStates: () => hostRegistry.workspaceStates(), subscribe: (listener) => phoneRegistry.subscribe(() => listener()) }, restoreWorkspaceClone);
    // The person's yes (Tynn #756, PR9b): what waited for it is restored now, by the same restore (it leaves what is already here alone).
    hostingStack?.trust.onTrusted?.((id) => restoreWorkspaceClone(id));
    // A WORKSPACE'S VERDICT MOVED (Tynn #364): untrusted, its kept processes are stopped and held and its schedules and flows
    // are not armed; trusted again, what was wanted starts and they are armed again. The Processes and Flows lists say which.
    hostingStack?.trust.onVerdict((id) => {
        processBookNow?.trustMoved(id);
        for (const p of planners) p.plan();
        flowsService.changed();
    });
    // THE WATCHER (Tynn #756, PR9c): what a teammate pushes to `.flows/`, `.processes/` or `.genie/tabs.json` is noticed and OFFERED,
    // with what the repo says beside what this machine has. The host only looks and says what it found: nothing is applied here;
    // applying one is the person's, asked of the watcher.
    const cloneWatch = new CloneWatch({
        workspaces: () => hostRegistry.workspaceStates().map((w) => ({ id: w.id, path: w.path, ...(w.asleep === true ? { asleep: true } : {}) })),
        restore: cloneRestorePortsNow(),
        stamp: async (path) => { try { const info = await statFile(path); return `${info.mtimeMs}:${info.size}`; } catch { return null; } },
        live: async (workspace) => withElements(
            { manifest: {}, manifestText: '{}\n', files: [] },
            elementSourcesFor({ services: { list: () => hostingStack?.engines.list() ?? [] }, settings: { workspaceValues: (w) => settings.workspaceValues(w) }, registry: hostRegistry, flows: { list: (w) => flowStoreNow?.list(w) ?? [] }, processes: { kept: () => processBookNow?.kept() ?? [] } }, workspace.id),
            workspace.id,
            workspace.path,
        ).model.files.map((f) => ({ path: f.path, value: f.value })),
    });
    cloneOffersService.attach({ watch: cloneWatch, trusted: async (id) => (await hostingStack?.trust.refresh(id).catch(() => null))?.trusted === true });
    cloneWatch.onChange((workspaceId, offers) => { if (offers.length > 0) lifecycleLog(`${workspaceId}: the repo has ${offers.length} change${offers.length === 1 ? '' : 's'} to offer: ${offers.map((o) => o.summary).join(', ')}`); });
    const cloneWatchTimer = setInterval(() => { cloneWatch.pass().catch((error: unknown) => say(`clone watch: ${error instanceof Error ? error.message : String(error)}`)); }, 30_000);
    cloneWatchTimer.unref();
    // THE MAIL WAKE (P3.2): mail reaches its agent with no window — told, or started for it under the person's refusals.
    // ISSUEWATCH's queue is the wake's second source (P5c): `push` starts a stopped agent through this same wake, `next-turn` waits.
    planKeepalive = wireHostPlanKeepalive({ host, registry: hostRegistry, inbox: own.inbox, waitingChanged: (id) => phoneRegistry.touchAgent(id), stoppedByPerson: (id) => stoppedByPerson.has(id), asked: (id) => own.attention.pending().some((q) => q.agentId === id), settings, log: (line) => { say(line); lifecycleLog(line); },
        stalledTurns, restart: (id) => (phoneApi ? phoneApi.invoke('agents.restart', [id, 'graceful', 'keepalive']) : Promise.reject(new Error('Genie’s agents are still starting'))) });
    clocks.push(planKeepalive);
    phoneRegistry.setWaiting((id) => planKeepalive?.waiting(id) ?? null);
    wireHostMailWake({ inbox: own.inbox, host, startSession: startAgent, starting: aboutToStart, registry: hostRegistry, settings, osaDir: osaHome, log: (line) => { say(line); lifecycleLog(line); }, issueWatch: issueWatch.delivery, safeMode: safeNow, stoppedByPerson: (id) => stoppedByPerson.has(id), held: heldWakes });
    // After the wake is wired, so that an agent of an earlier run is told what went with it (Tynn #512).
    void complianceMail.tellLost();
    void complianceAsking.resume();
    // After the wake, which hears only mail sent once it is wired. A member's proof and whose councils these are both follow the sign-in and the registry, so each is looked at again too.
    clocks.push(startCouncilNotices(councilNotices, (listener) => { workspacesListeners.add(listener); void tynnOpening.then((account) => { account.onChange(listener); listener(); }, () => {}); const off = councils.onChange(listener); return () => { workspacesListeners.delete(listener); off(); }; }));
    bootStep('sessions', stepAt);
    // Its queue is picked up once the sessions are up (the host itself was built before the remote host, below).
    crossStation.start();
    guestMail.start();
    visitMail.start();
    contactMail.start();
    mcp = startHostMcp({
        agentHomes,
        crossStation: {
            peers: async (caller) => (await Promise.all([crossStation.peers(caller), visitMail.peers(caller), contactMail.peers(caller)])).flat(),
            // Another person's agent first (Tynn #1268): null = that address is not one.
            send: async (caller, to, text) => (await guestMail.send(caller, to, text)) ?? (await visitMail.send(caller, to, text)) ?? (await contactMail.send(caller, to, text)) ?? crossStation.send(caller, to, text),
        },
        toolCalls,
        stores: stores.stores,
        settings,
        records: () => hostRegistry.listAgents(),
        registry: hostRegistry,
        // createAgent, once the person approved (Tynn #1015): this host's own Add agent (project.json, AGENT.md, its registry),
        // with or without a window.
        createAgent: createThroughAddAgent((method, args, context) => (phoneApi ? phoneApi.invoke(method, args, context) : Promise.resolve({ ok: false, reason: 'Genie’s agents are still starting' })), (id) => phoneRegistry.find(id as AgentId), (id, by) => phoneRegistry.setCreatedBy(id as AgentId, by)),
        nameWaits: (workspaceId, name) => archive.usedAgain(workspaceId, name, true),
        // agentMcp, the default agent's (Tynn #1033): through the same operations as an agent's settings.
        ...(hostingStack ? { agentMcp: {
            sites: appSites,
            tell: (id: string, text: string) => { host.notice(id as AgentId, text, { chat: true }); },
            workspaceMcpOff: (workspaceId: string) => hostRegistry.workspaceMcpOff(workspaceId),
            look: async (id: string) => (await phoneApi?.invoke('agents.appMcp', [id]) ?? NOT_YET) as AppMcpView | typeof NOT_YET,
            setAppMcp: async (id: string, change: AppMcpChange) => (await phoneApi?.invoke('agents.setAppMcp', [id, change]) ?? NOT_YET) as { ok: true } | typeof NOT_YET,
            setMcpServer: async (id: string, name: string, on: boolean) => (await phoneApi?.invoke('agents.setMcpServer', [id, name, on]) ?? NOT_YET) as { ok: true } | typeof NOT_YET,
        } } : {}),
        approvedInTynn: async (workspaceId, name) => { const projectId = workspaceTynnProject(workspaceId); return projectId === null ? null : tynnApprovedAgent(tynnRequest, projectId, name); },
        probe: (id) => host.probe(id),
        lastRowAt: (id) => host.rowsFor(id).at(-1)?.at ?? null,
        reportPlan: (id, steps) => host.reportPlan(id, steps),
        serviceExec: makeServiceExec(systemProcessTree, processSupervisor, (id, run) => { host.commandStarted(id as AgentId, run); }),
        // The agents' `sites` / `services` act only in a trusted workspace (Tynn #753): the verdict as last read, as a shell call reads it.
        workspaceTrusted: (workspaceId) => !hostUntrustedNow({ workspaceId }),
        // The agents' `playwright install` reads the verdict now (Tynn #364).
        workspaceTrustedNow: (workspaceId) => hostTrustedNow(workspaceId),
        // An agent's `sites open` (Tynn #1046 D2): in this host's browser, in the background; every window pulses the site's
        // workspace for the person (a `site-opened` tool signal). With no window it opens all the same.
        openInBrowser: hostOpensSite({
            open: (url) => browserService.call('open', [url, 'background'], 'genie-host'),
            sites: () => hostingStack?.sites.list() ?? [],
            signal: (signal) => { engine.callback({ name: 'toolSignal', signal }); },
        }),
        window: { connected: () => engine.windowConnected(), call: (call: ForwardedToolCall) => engine.forwardTool(call) as Promise<McpToolResult> },
        openFileLater: (call) => engine.callback({ name: 'openFileForUser', call }),
        capabilities,
        signal: (signal) => {
            if (signal.kind === 'action' && signal.action === 'thumbsup' && signal.reason?.trim().toLowerCase() === 'shutdown') { agentShutdown.acknowledge(signal.agentId); for (const d of cliDrains) d.acknowledge(signal.agentId); }
            engine.callback({ name: 'toolSignal', signal });
        },
        // `checkIssues` and imDone's count line (Tynn #934 task #1474): this host's own IssueWatch, a window open or not.
        issueWatch: hostIssueWatchTools({ issueWatch, projectFor: workspaceTynnProject, recheckSignIn: () => { void recheckTynn(); } }),
        // An agent's word on a security alert (Tynn #1118, #1195): shown beside it, and GitHub is asked again at once.
        securityNotices: { handled: (workspaceId, ref, mark, agentId) => securityAlerts.handled(ref, { ...mark, at: Date.now() }, { workspaceId, agentId }) },
        forwardedCalls,
        // THE AGENTS' `playwright` (Tynn #846): what Genie has, and asking it for a version.
        playwright: playwrightToolPort({ toolchainDir: playwrightToolchain, fs: nodePhpVersionsFs(), installer: playwrightInstaller, workspacePath: (id) => hostRegistry.workspace(id)?.path ?? null }),
        // `logs` reads a kept process's output from before a restart too (Tynn #860); a site's server, the supervisor's tail.
        processes: { book: hostBook, logs: (id, lines) => processBookNow?.log(id, lines) ?? processSupervisor.readLog(id, lines), runNow: (id) => hostBook.runNow(id) },
        terminals: { list: () => terminalHost.list(), open: (options) => terminalHost.open(options), write: (id, data) => terminalHost.write(id, data), scrollback: (id) => terminalHost.scrollback(id), finished: (id) => terminalHost.finished(id), refusal: (ws) => terminalHost.refusal(ws), scrollbackCap: 1_000_000 },
        terminalAsks,
        // A shell an agent opens sees the workspace's service variables and Genie's MCP endpoint, as the person's do.
        terminalEnv: shellEnv,
        // Tynn #833: an agent's Stop is its own (`by`); a person's flow only through the person's approval on the Deck. Tynn #839: Run now names who pressed it.
        flows: { store: hostFlows, runNow: (id, by) => hostFlows.runNow(id, by), stopRun: (id, by) => flowsService.stopRun(id, by), approve: (caller, action, detail, call) => approvals.gate(caller, action, detail, call) },
        // THE AGENTS' `council` (Tynn #865): an agent's own actions in this host's councils, and none of an owner's.
        councils: councils.forAgents,
        // THE AGENTS' `pin` (Tynn #1611): what each pins for the person, its own alone.
        pins,
        // THE AGENTS' `compliance` (Tynn #512): each agent's own workspace, and nothing that lets a file through to git.
        compliance,
        // THE AGENTS' `deploy` (Tynn #875): each agent's own workspace; it approves nothing, and connects nothing. None while there is no provider to deploy to.
        ...(DEPLOYS ? { deploy: deployment.forAgents } : {}),
        // `computerLoad` (Tynn #1439): the genie agent sees everybody's programs, any other its own.
        ...(computerLoad ? { computerLoad } : {}),
        openedBy: (terminalId, agentId) => { openers.opened(terminalId, agentId); },
        // THE AGENTS' `mail` (Genie Mail G6): the inbox book and the shared Mailpit, both this host's.
        ...(hostingStack?.mail ? { mail: hostingStack.mail } : {}),
        // THE AGENTS' `sites` AND `services` (Tynn #444): this host's own hosting (P5a) under its own supervisor — what the
        // Hosting and Services tabs show. Only `sites open` still goes to a window.
        ...(hostingStack ? {
            hosting: {
                sites: hostingStack.sites,
                envelopeSites: hostingStack.envelopeSites,
                engines: hostingStack.engines,
                supervisor: processSupervisor,
                routes: () => hostingStack.routes(),
                engineStatuses: () => hostingStack.engineStatuses(),
                startEngine: (id: string) => hostingStack.startEngine(id, 'work'),
                startDocker: () => hostingStack.startDocker('work'),
                stopEngine: (id: string) => hostingStack.stopEngine(id),
                removeEngine: (id: string, options: { deleteData: boolean; workspaceId?: string }) => hostingStack.removeEngine(id, options),
                engineDependents: (id: string) => hostingStack.engineDependents(id),
                updateEngine: (id: string, options: { consent: boolean; approvedDependents?: readonly string[] }) => hostingStack.updateEngine(id, options),
            },
        } : {}),
        flowCallers: { callerFor: (key) => flowCallers.callerFor(key) ?? gappCallers.callerFor(key) },
        takeOverCaller: (id) => takeOverHost.callerFor(id),
        // The plugins' tools, run here (ADF A3): an official one in process, anyone else's in its sandboxed child. The Genie
        // API a plugin may ask for, by name: knowledge search only, for now; everything else is not offered.
        plugins: hostPluginTools(pluginsService, {
            sandboxDir: join(home, 'plugin-sandbox'),
            api: async (method, params) => {
                if (method === 'knowledge.search') return own.knowledge.search({ ...(typeof params === 'object' && params !== null ? params : {}) } as never);
                throw new Error(`${method} is not offered to plugins`);
            },
        }),
        endpointFile: join(home, 'mcp-endpoint.json'),
        osaDir: osaHome,
        log: (line) => { say(line); lifecycleLog(line); },
        // The agents that wait for it are let go, or told why not yet (Tynn #1230); Settings and their pages show the same.
        changed: () => {
            if (!mcp) return;
            const wait = mcp.wait();
            holdForMcp(mcpHold, wait, () => { if (!shuttingDown) sessionsForInbox?.launchUnblocked(); });
            if (wait === null) for (const serving of [...onMcpServing]) serving();
            featureChanged();
        },
    });
    hostView.refresh();
    // OLD LOCAL STAGING, swept once after boot (Tynn #955): the window's composition swept it before, so with no window it never was.
    stopStagingSweep = scheduleStagingSweep(home, { sweep: (h, d) => LocalStagingArea.sweepOld(h, d), warn: say });
    // The scratch of hosts before this one: a window clears it when it starts, and this host may run with none (Tynn #1362).
    stopScratchSweep = scheduleScratchSweep(home, { log: say });
    // After both are defined (openFlows, openProcessBook): the kept processes, the flows and Genie 1's data, at boot.
    void importFromV1(v1DatabaseFrom(process.env));
    // THE WORKSPACE AGENT FILES, kept here with or without a window (Tynn #898 step 2e-2, host-workspace-files.ts): every
    // workspace once the MCP server is up, each one added after, and again on a Tynn sign-in or out.
    {
        let stopWorkspaceFiles: (() => void) | null = null;
        let stopped = false;
        clocks.push({ stop: () => { stopped = true; stopWorkspaceFiles?.(); filesAgain.stop(); agentFilesTrust.close(); void withoutHosting?.close(); } });
        void mcp.ready().then(() => {
            if (stopped) return;
            stopWorkspaceFiles = syncWorkspaceFiles({
                workspaces: () => phoneRegistry.listWorkspaces(),
                everyWorkspace: () => hostRegistry.workspaceStates(),
                removeEarlierHook: (path) => withConfig(path, () => removeEarlierStopHook(path)),
                onWorkspacesChanged: (listener) => phoneRegistry.subscribe(() => listener()),
                tynnSignedIn: () => tynnAccountNow?.status().signedIn === true,
                onTynnChanged: (listener) => {
                    let off: (() => void) | null = null, done = false;
                    void tynnOpening.then((account) => { if (!done) off = account.onChange(listener); }, () => {});
                    return () => { done = true; off?.(); };
                },
                onMcpServing: (listener) => { onMcpServing.add(listener); return () => { onMcpServing.delete(listener); }; },
                onMayWrite: (listener) => agentFilesTrust.onMayWrite(listener),
                // The same registry the loop lists and follows (phoneRegistry), so a workspace it was told of is found here.
                tynnProject: (workspaceId) => { const w = phoneRegistry.workspace(workspaceId); return w ? tynnProjectOf(w.path) : null; },
                syncAgentDocs: (path) => featureFiles.syncAgentDocs(path),
                syncConfig: (path) => featureConfig(path),
                log: (line) => { say(line); lifecycleLog(line); },
            });
        });
    }
    host.subscribe(() => { lastBusy = Date.now(); });
    // THE HOST'S SIGN OF LIFE (safe mode): when, and which agents have a session — what the next start reads if this run
    // dies. Small and atomic; unref'd, so it never holds a host that is otherwise done.
    startBeat({ ...lifeOf(host, managed !== null), onChange: (l) => host.subscribe(() => l()), beat: (ids, midTurn) => { safeMode.beat(ids, midTurn); } });
    /*
     * EVERY PROCESS THE WINDOW STARTS, STARTED HERE (the host split, P2.1; plan §11a): #1405's spawn host as THIS
     * process's children — `processes` (exec, streams, supervised ptys) and `terminals` (interactive shells) — so a site,
     * a queue worker and an open terminal outlive the window, and the next window takes them back.
     */
    // A PTY NEVER OUTLIVES ITS OWNER (bug B, VM job 76): what a dead host left running — its spawn hosts SIGKILLed with it,
    // so nothing ended their ptys — is reaped before this host starts its own (main/pty-ledger.ts). Then the ledger is ours.
    const ptyLedgerFile = join(runtime, 'ptys.json');
    const leftover = readPtyLedger(ptyLedgerFile);
    if (leftover) reapLeftoverPtys(leftover, realReapPorts((line) => { say(line); lifecycleLog(line); }));
    const writePtys = (ptys: ReadonlyArray<{ profile: string; id: string; pid: number }>): void => {
        try { writePtyLedger(ptyLedgerFile, { owner: process.pid, ptys: ptys.map((p) => ({ ...p, start: procStart(p.pid) })) }); } catch (error) { say(`pty ledger not written: ${error instanceof Error ? error.message : String(error)}`); }
    };
    writePtys([]);
    bootStep('mcp', stepAt);
    relay = startSpawnRelay({
        entry: process.env.GENIE_SPAWN_HOST_ENTRY && process.env.GENIE_SPAWN_HOST_ENTRY.length > 0 ? process.env.GENIE_SPAWN_HOST_ENTRY : join(dirname(fileURLToPath(import.meta.url)), 'spawn-host.js'),
        send: (profile, frame) => {
            if (profile === 'processes') { engine.spawnFrame(profile, frame); return; }
            // This host's own children: their frames are its own, and their "ready" is when their clients may open.
            const client = ownChildren[profile];
            client.linkFrame(frame);
            if (frame.kind === 'event' && frame.channel === 'host.ready') {
                void client.linkUp().then(() => {
                    if (profile === 'supervised') {
                        supervisedLink.setUp(true);
                        /*
                         * THIS HOST CREATES NO PROCESS ON ITS OWN THREAD (Tynn #532): Windows creates one synchronously on the
                         * calling thread, and one git read held this host 295 ms. Its git and its commands (execFileRunner)
                         * are created by this child while it is up; between its lives, here, as before.
                         */
                        setGitExecRoute(supervisedClient.gitExec);
                        routeExecThroughSpawnHost(supervisedClient);
                    }
                }).catch((error: unknown) => lifecycleLog(`${profile} spawn host did not come up: ${error instanceof Error ? error.message : String(error)}`));
            }
        },
        // Between their lives, opens are refused in words (a crash the supervisor backs off from), never sent into nothing.
        onChildExit: (profile) => {
            if (profile === 'supervised') { supervisedLink.setUp(false); setGitExecRoute(null); routeExecThroughSpawnHost(null); }
            if (profile !== 'processes') ownChildren[profile].linkDown(`the ${profile} spawn host exited`);
        },
        log: (line) => { say(line); lifecycleLog(line); },
        onPtys: (ptys) => {
            writePtys(ptys);
            loadTold.ptys(ptys);
            openers.changed();
        },
        onChildStart: (profile, pid) => { loadTold.spawnHost(profile, pid); },
    });

    // This host's OWN endpoint (a local socket or pipe, token-checked): every window here is local — the only kind asked to
    // elevate for the hosting, or sent the local state (P5a.2). P5d: a remote path accepts as not local.
    server.on('connection', (socket) => engine.accept(lineTransport(socket), { local: true }));

    bootStep('spawn hosts', stepAt);
    // A host started late on purpose, for the real-window test only (host-wait-window.ts testReadyDelayMs).
    await sleepFor(testReadyDelayMs(process.env));
    // A cloud workstation that ended suddenly had no time to write down who ran (Tynn #1618): its last sign of life says it.
    await comeBackAfterSuddenEnd(registryStore, safeMode.comingBack()).catch((error: unknown) => { const line = `the agents to start again after the sudden end could not be recorded: ${error instanceof Error ? error.message : String(error)}`; say(line); lifecycleLog(line); });
    // Read before anything can start one: who the last host's end recorded.
    restoreStates.expect(await Promise.all([registryStore.readRunningAtQuit(), registryStore.readInterruptedAtQuit()]).then((lists) => lists.flat().filter((id) => hostRegistry.find(id) !== null), () => []));
    // The token first, then the record that points at it: a window that reads the record can always read the token.
    await writeTextPrivate(tokenFile, token);
    if (process.platform !== 'win32') chmodSync(tokenFile, 0o600);
    const record: HostRecord = { pid: process.pid, endpoint, protocol: ENGINE_PROTOCOL, build, startedAt: Date.now() };
    await writeTextPrivate(recordFile, JSON.stringify(record));
    // From here on this host is a run of its own (Tynn #1153): its end without a clean one is a crash. Not before its record is on the
    // disk (Tynn #1852): a full disk ends a start at the latest there, and that is none.
    safeMode.served();
    starts = false;
    starting.served();
    say(`serving ${endpoint} (protocol ${ENGINE_PROTOCOL}, build ${build})`);
    lifecycleLog(`host serving pid=${process.pid} build=${build}`);
    // What keeps a cloud workstation reads here that this host lives, and what a restart would cut off (managed-status.ts).
    const stopMachineStatus = managed === null ? () => {} : startMachineStatus({
        file: join(runtime, 'workstation-status.json'), pid: process.pid, version: hostGenieVersion, schedule: inMs, log: say,
        read: () => ({
            relay: relayHostService.status().relay.state, signedIn: tynnAccountNow?.status().signedIn === true, why: machineSignIn?.why() ?? null,
            agentsWorking: hostRegistry.listAgents().filter((a) => host.probe(a.id)?.inTurn === true).length, terminals: terminalHost.list().length, safeMode: safeNow(),
        }),
    });
    // THE AGENTS COME BACK HERE when the launcher started this host (Tynn #1058 L6, boot-restore-owner.ts): it swaps hosts
    // with no window open, so the record the drain wrote is this host's to restore, once, as the window's boot does
    // without a launcher (§7.6, relaunch-restore.ts: spaced starts, the mid-turn ones resumed, each kept until it started).
    // An agent that is always open has its turn before it is started again (Tynn #1526). It waits for that a moment at most.
    const trimmed = Promise.race([kept.beforeStarts(), sleepFor(TRIM_WAIT_MS)]);
    if (restoresAtBoot('host', process.env, managed !== null)) {
        // An agent whose provider is held (its CLI is being replaced) waits for it, then takes its turn.
        const turn = spacedAfterHold(providerHold, RESTORE_GAP_MS);
        // So does every agent while Genie's own MCP does not serve (Tynn #1230).
        const mcpTurn = spacedAfterHold(mcpHold, RESTORE_GAP_MS);
        const comingBack: Promise<void>[] = [];
        void restoreAfterRelaunch({
            safeMode: safeNow,
            pending: () => registryStore.beginRestore(),
            started: async (agentId) => { restoreStates.started(agentId); await registryStore.restoreStarted(agentId); },
            name: (agentId) => hostRegistry.find(agentId)?.name ?? agentId,
            schedule: (fn, ms) => { comingBack.push(new Promise((done) => { setTimeout(() => { void fn().finally(done); }, ms); })); },
            start: async (agentId, resume) => {
                const record = hostRegistry.find(agentId);
                if (!record) return;
                await mcpTurn(GENIE_MCP);
                await turn(record.provider);
                await folderFree(accounts.activeFor(record.provider));
                await trimmed;
                // A tool server that said "too many requests" to one started before it (Tynn #1483): not into the same full minute.
                await toolServerWaits.hold(record.name);
                // Still on the list the shutdown wrote or kept: the next host starts it.
                if (shuttingDown) throw new Error('Genie is shutting down');
                const goOn = safeMode.comingBack()?.midTurn.includes(record.id) === true ? RESUME_AFTER_SUDDEN_END : RESUME_AFTER_RESTART;
                const started = await startAgent(record, phoneCwd(record), { why: 'boot-restore' });
                if (!started.ok) {
                    restoreStates.failed(record.id, started.reason);
                    phoneRegistryNow?.touch();
                    if (resume) await host.recordOwed(record.id, goOn, 'genie');
                    throw new Error(started.reason);
                }
                // What was held over the restart goes first, then the word to go on (Tynn #1535).
                await host.deliverKept(record.id, resume ? { text: goOn, by: 'genie' } : undefined);
            },
            log: (line) => { say(line); lifecycleLog(line); },
        }).then(async (outcome) => {
            if (outcome === 'held') restoreStates.nothingStarts();
            // What came due over the update starts once its agents are back (Tynn #1535); one that waits long holds nobody up for ever.
            await Promise.race([Promise.all(comingBack), sleepFor(MAKE_UP_WAIT_MS)]);
        }).finally(() => { if (!shuttingDown) { updateHold.back(); own.inbox.startIsOver(); void workspaceMoves.takeUp(); } });
    } else { restoreStates.nothingStarts(); updateHold.back(); own.inbox.startIsOver(); void workspaceMoves.takeUp(); }
    // Whoever connected before the list was read sees them starting now.
    phoneRegistryNow?.touch();

    async function shutdown(why: string): Promise<void> {
        if (shuttingDown) return;
        shuttingDown = true;
        try {
            hangWatchdog.shuttingDown();
            holdWaiting();
            say(`shutting down: ${why}`);
            stopMachineStatus();
            // Who comes back, before anything here can end a session or a turn (Tynn #1602): on a cloud workstation too, whose container is
            // stopped without an update or a Quit before it (Tynn #1567).
            await recordBeforeStop(recordAtStop, (error) => { const line = `host shutdown: the agents to start again could not be recorded: ${error instanceof Error ? error.message : String(error)}`; say(line); lifecycleLog(line); });
            mcpRecovery.dispose();
            toolServerWaits.close();
            // ITS PROGRESS, SAID AS IT GOES (Tynn #1079; core/stop-progress.ts): an update began it at the launcher's yes.
            const stopping = stopSaid();
            stopping.step('agents', host.count);
            if (marketplaceHost) await marketplaceHost.close().catch((error: unknown) => say(`Marketplace shutdown: ${error instanceof Error ? error.message : String(error)}`));
            lifecycleLog(`host shutdown pid=${process.pid} reason=${why}`);
            browserService.quit();
            stopStagingSweep();
            stopScratchSweep();
            logins?.dispose();
            const bound = new Promise<void>((r) => setTimeout(r, 10_000).unref());
            // Every session stopped and its stop verified, every write drained — bounded, so a stuck stop never keeps a
            // host nobody wants.
            const agentsLeft = setInterval(() => stopping.step('agents', host.count), 500);
            // A review first: it ends because Genie stops, and is told as that.
            flowsService.builtins()?.quit();
            // A reading of an account beside them: it may be renewing that sign-in, so it ends by itself when it can (Tynn #1378).
            await Promise.all([Promise.race([host.stopAll().then(() => host.drained(2_000)), bound]).catch(() => undefined), cliReadings.close(QUIT_READING_MS), claudeSignIns.quit(), cloudTests.quit()]);
            clearInterval(agentsLeft);
            stopping.step('terminals', terminalHost.list().length);
            // ITS TERMINALS (§7.1: nothing Genie spawned outlives it; Tynn #953): this host holds them, so it ends them, never
            // a window asking for it first. An upgrade once jammed on 31 orphaned OpenConsole.exe processes.
            terminalHost.closeAll();
            takeOverHost.shutDown();
            // A CLI being replaced is given its end (bounded, under the launcher's own stall bound); one that is still cut off is
            // checked and repaired at the next start (cli-update-marks.ts).
            if (START_PROVIDERS.some((p) => providerHold.words(p) !== null)) {
                stopping.step('tool updates');
                await Promise.race([Promise.all(START_PROVIDERS.map((p) => providerHold.wait(p))), sleepFor(30_000)]);
            }
            stopping.step('services');
            files?.close();
            issueWatch.stop();
            assignedNow?.stop();
            contactMail.stop();
            hostContactsNow?.stop();
            await mcp?.stop();
            approvals.cancelAll('Genie is shutting down');
            hostFeatures?.close();
            own.knowledge.close();
            councils.close();
            // THEN EVERYTHING THIS HOST SUPERVISES (P5a.3): its sites, the front door's Caddy, the kept processes — stopped, then
            // the hosting's own part, then the spawn-host children end. The engines' containers keep running: databases
            // outlive "Shut down everything", and the next host's reconcile finds them (host-shutdown.ts).
            await stopHostedSaid();
            stopping.step('hosting');
            await appInboxDoor.close().catch(() => undefined);
            await gappServer?.close().catch(() => undefined);
            await takeOverFilesGone();
            // After every door mail comes in by, and before the next host may open it (Tynn #1257).
            // A step of its own: on a slow disk its copy takes a while, and the launcher ends a host that stands still in one (Tynn #1577).
            stopping.step('mail');
            // It says that it goes on while it waits (Tynn #1684). One the system asks for waits no longer than before, counted from the stop.
            await own.inbox.close(undefined, undefined, { waiting: (left, words) => stopping.step('mail', left, words), ...(why === 'SIGTERM' || why === 'SIGINT' ? MAIL_COPY_SYSTEM_STOP : {}) });
            // What is still being saved lands before this host ends itself (Tynn #1397): a phone's last connection, a renewed sign-in.
            stopping.step('saves');
            const unsaved = await savesSettled(SAVES_ON_STOP_MS);
            if (unsaved > 0) lifecycleLog(`host shutdown: ${unsaved} file(s) were still being saved after ${SAVES_ON_STOP_MS / 1000} s`);
            // While its record still says that this host runs: no launcher starts another beside it (Tynn #1146).
            if (why === 'an update is installing') await updatesService.beforeExit();
            // From here nobody can reach this host and the next one may start, which takes this one's saves for over (Tynn #1338):
            // so a record that cannot be removed does not stop it from ending.
            server.close();
            try {
                // Only this host's record: a newer host may already have written its own.
                const current = parseHostRecord(readOrNull(recordFile));
                if (current?.pid === process.pid) {
                    rmSync(recordFile, { force: true });
                    rmSync(tokenFile, { force: true });
                }
            } catch (error) {
                lifecycleLog(`host shutdown: its record could not be removed: ${error instanceof Error ? error.message : String(error)}`);
            }
            loadTold.stop();
            stopping.step('exit');
            // THE CLEAN-EXIT MARKER, LAST (Tynn #386): everything above ended; its absence at the next boot is safe mode.
            safeMode.writeCleanExit(why);
            process.exit(0);
        } finally {
            // Normal exit never returns. If teardown throws or an exit hook returns, this host
            // must not retain a permanent work hold or an updater stuck in installing.
            try { updatesService.updates.cancelDrain(); }
            finally { shuttingDown = false; }
        }
    }
    // The updater's own clock (AUTO_CHECK): stopped with the host's other clocks, first, at "Shut down everything".
    clocks.push({ stop: updatesService.startAutoCheck((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); }) });
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGINT', () => void shutdown('SIGINT'));

    // IDLE EXIT: nothing running and no window for that long. While an agent runs, the host stays — that is the point.
    // With GENIE_HOST_IDLE_MS=0, and on a cloud workstation, there is no idle exit at all (P10.1c, Tynn #1567), so no clock.
    const idleMs = hostIdleMs(process.env.GENIE_HOST_IDLE_MS, managed !== null);
    if (idleMs !== null) {
        setInterval(() => {
            const step = hostIdleStep({ agents: host.count + (hostContactsNow?.connections() ?? 0), windows: engine.clients, ptys: relay?.live() ?? 0, moves: movesNow?.running().length ?? 0, ...onTheClock(hostFlows.list(), hostBook.kept()) }, lastBusy, Date.now(), idleMs);
            lastBusy = step.lastBusy;
            if (step.exit) void shutdown(`idle ${Math.round(idleMs / 1000)} s with nothing held and no window`);
        }, Math.min(30_000, Math.max(1_000, Math.floor(idleMs / 4)))).unref?.();
    } else {
        say(managed ? 'idle exit off (a cloud workstation)' : 'idle exit off (GENIE_HOST_IDLE_MS=0)');
    }
    // Kept alive by the server; the interval above is unref'd so it never holds a host that is otherwise done.
}

/** The host before this one: by its record, and by the note of its stop when that is all it left. */
function previousHosts(): (WriterRecord | null)[] {
    const record = parseHostRecord(readOrNull(recordFile));
    return [record && { pid: record.pid, at: record.startedAt }, writerOf(readOrNull(stopProgressFile(runtime)), (r) => r['at'])];
}
function windowRecord(root: string): WriterRecord | null {
    return writerOf(readOrNull(genieRunningFile(root)), (r) => Date.parse(String(r['startedAt'])));
}
function writerOf(text: string | null, at: (record: Record<string, unknown>) => unknown): WriterRecord | null {
    try {
        const record = JSON.parse(text ?? 'null') as Record<string, unknown> | null, when = record && at(record);
        return record && Number.isSafeInteger(record['pid']) && (record['pid'] as number) > 0 ? { pid: record['pid'] as number, at: typeof when === 'number' && Number.isFinite(when) ? when : null } : null;
    } catch { return null; }
}

function readOrNull(file: string): string | null {
    try { return readFileSync(file, 'utf8'); } catch { return null; }
}

/**
 * Listen on the endpoint once. On POSIX a socket file left by a host that died is removed — but only after a connect to
 * it is refused (a live host answers). `false` = a live host owns it.
 */
function listenOnce(server: Server, endpoint: string): Promise<boolean> {
    const attempt = (): Promise<'ok' | 'busy'> => new Promise((resolve, reject) => {
        const onError = (error: NodeJS.ErrnoException): void => { server.off('listening', onListening); if (error.code === 'EADDRINUSE') resolve('busy'); else reject(error); };
        const onListening = (): void => { server.off('error', onError); resolve('ok'); };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(endpoint);
    });
    return attempt().then(async (first) => {
        if (first === 'ok') return true;
        if (process.platform === 'win32') return false;
        const live = await new Promise<boolean>((resolve) => {
            const probe = connect(endpoint);
            probe.once('connect', () => { probe.destroy(); resolve(true); });
            probe.once('error', () => resolve(false));
        });
        if (live) return false;
        rmSync(endpoint, { force: true });
        return (await attempt()) === 'ok';
    });
}

/** Takes back what this start has replaced (SafeMode.neverBegan); `null` before it replaced anything. */
let neverBegan: (() => void) | null = null;
/** Until it serves. */
let starts = true;
/** A START THE DISK DID NOT LET THROUGH (Tynn #1852) is no crash, and its exit code says so to the launcher: its log is on that disk too. */
function endForNoRoom(error: unknown): void {
    const why = starts ? noRoomFor(error, home) : null;
    if (why === null) return;
    say(`the disk with ${home} ${why === 'full' ? 'is full' : 'cannot be written'} (${error instanceof Error ? error.message : String(error)})`);
    neverBegan?.();
    process.exit(EXIT_NO_ROOM[why]);
}

void main().catch((error: unknown) => {
    say(`could not start: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    endForNoRoom(error);
    process.exit(1);
});
