/**
 * WHAT BECOMES OF EVERY TYPED WORD (Tynn #1287; the owner: typed text is never lost). Every field a person can type in, by file,
 * and what is done with it. test/typed-text-list-1287.test.ts reads the renderer and holds this list to it: a new field is named
 * here or the test is red.
 *
 * - `kept`: on this computer's disk until it is sent, cleared or cancelled; it survives a restart.
 * - `open`: for as long as its form is open, whatever changes meanwhile, and after a no. Not kept further YET: their number may
 *   only go down.
 * - `due`: must be kept on disk and is not yet: until then it lives as long as its window. The first ones the keeper takes.
 * - `file`: the text of a file or a flow, which its own editor holds as unsaved.
 * - `address`: where a page is; what is typed stays while the field has the cursor.
 * - `search`: a search or a filter. Not kept.
 * - `secret`: a password, a code, a pass or a key. Never kept, in memory or on disk.
 * - `confirm`: a name typed to say yes to something that cannot be taken back. Never kept: it is typed each time.
 */
export type TypedText = 'kept' | 'open' | 'due' | 'file' | 'address' | 'search' | 'secret' | 'confirm';

export const TYPED_TEXT: Readonly<Record<string, Readonly<Record<string, TypedText>>>> = {
    'components/AccountKey.tsx': { 'label': 'secret' },
    'components/AccountsSettings.tsx': { '`New name for ${account.label}`': 'open' },
    'components/AddAccountForm.tsx': { 'Name': 'open', 'called': 'open' },
    'components/AddForms.tsx': { 'name': 'open', 'command': 'open', 'hostPort': 'open', 'root': 'open', 'image': 'open', 'port': 'open', 'env': 'secret', 'major': 'open', 'title': 'open', 'body': 'open', 'folder': 'open', 'scheduleCustom': 'open' },
    'components/AddWorkspaceModal.tsx': { 'data-field=workspace-name': 'open' },
    'components/AddWorkspacePreview.tsx': { 'Search your repositories': 'search', 'url': 'open' },
    'components/AddWorkspaceWizard.tsx': { '`Name for ${r.relPath}`': 'open', 'data-field=workspace-name': 'open' },
    'components/AgentSkills.tsx': { 'Search skills and commands': 'search' },
    'components/AgiRemoteChoice.tsx': { 'Remote URL': 'open' },
    'components/AppInboxCard.tsx': { 'New script key name': 'open' },
    'components/AppWakeCapControl.tsx': { '`App mail turns an hour for ${agentName}`': 'open' },
    'components/ApprovalCard.tsx': { 'noteHint ?? \'Note with your answer\'': 'open' },
    'components/ArtBoardPanel.tsx': { '`Comment on ${p.title}`': 'open' },
    'components/AwsProfileFields.tsx': { 'label': 'open' },
    'components/ChatFlyout.tsx': { '!thread ? \'Message this agent\' : mailOnly ? `send to ${thread.name}\'s inbox${elsewhere ? ` — in ${elsewhere}` : \'\'}` : approval && approvalKeys && lettersAnswer ? `Reply to ${addressee}, or answer with A / D` : `Message ${addressee}`': 'kept' },
    'components/ChipsRow.tsx': { 'data-find': 'search' },
    'components/ClaudeSignIn.tsx': { '`Sign-in code for ${signIn.label}`': 'secret' },
    'components/CommandWindow.tsx': { 'Search prompts, actions, workspaces, agents…  (p> a> w> @>)': 'search' },
    'components/ComplianceTables.tsx': { '`Who has it in hand: ${title}`': 'due', 'The customer\'s questions, one on a line': 'due', '`What you say to question ${i + 1}`': 'due' },
    'components/ConnectMenu.tsx': { 'Share link': 'secret' },
    'components/CouncilMembers.tsx': { '`weight-${c.members.indexOf(m)}`': 'open' },
    'components/CouncilSettings.tsx': { 'council-weight': 'open', '`workflow-${name}`': 'open', 'workflow-kind': 'open' },
    'components/CouncilsPage.tsx': { 'Your reason': 'open', 'council-name': 'open', 'council-domain': 'open', 'council-subjects': 'open', 'council-kind': 'open' },
    'components/DesignedTab.tsx': { 'data-tab-name': 'open' },
    'components/DocumentEditor.tsx': { 'Editor': 'file' },
    'components/ElevationPrompt.tsx': { 'password': 'secret' },
    'components/FeatureSurfaces.tsx': { 'q': 'search', 'Playwright version to install': 'open', 'def.label': 'open', 'data-settings-search': 'search', 'Threshold, percent of the window used': 'open', 'Prompt name': 'open', '`Text of ${prompt.label}`': 'open', 'New prompt name': 'open', 'New prompt text': 'open', 'host': 'open', 'pin': 'secret', 'label': 'open', 'code': 'secret', 'url': 'address' },
    'components/FileOpModal.tsx': { 'name': 'open' },
    'components/FlowEditorWindow.tsx': { 'Flow name': 'open', 'Editor': 'file' },
    'components/FrontMatterDrawer.tsx': { 'title: My document\ntags:\n  - draft': 'file', '`Key ${f.key}`': 'file', 'New key': 'file', '`Value of ${field.key}`': 'file' },
    'components/GenieBrowserChrome.tsx': { 'address': 'address' },
    'components/InboxFlyout.tsx': { 'Search the AgentInbox': 'search', 'Search this thread': 'search', 'Message': 'open' },
    'components/MarketplacePane.tsx': { 'Search the Marketplace': 'search' },
    'components/McpServerPanel.tsx': { 'Filter tools': 'search' },
    'components/MobileShell.tsx': { 'text': 'open', 'pin': 'secret', 'label': 'open' },
    'components/MoveWorkspaceCard.tsx': { 'data-move-destination': 'open' },
    'components/NewAgentModal.tsx': { 'data-new-agent-field=name': 'open', 'data-new-agent-field=purpose': 'open' },
    'components/QuestionForm.tsx': { '`note${i}`': 'kept' },
    'components/RepoChangesPanel.tsx': { 'New branch name': 'open', 'CommitComposer': 'open', 'Tag name': 'open' },
    'components/SafeModeBanner.tsx': { 'data-crash-report-text': 'open', 'data-crash-report-notes': 'open' },
    'components/Sidebar.tsx': { 'agentView ? \'Filter agents\' : \'Filter workspaces\'': 'search' },
    'components/SitePanel.tsx': { 'moic.gen': 'address' },
    'components/TynnBoardForms.tsx': { 'Title': 'open', 'Description': 'open', 'Why': 'open' },
    'components/TynnBoardPanel.tsx': { '`Why: ${step.label}`': 'open' },
    'components/TynnFeaturesPanel.tsx': { 'Title': 'open', 'Description': 'open', 'Docs URL (optional)': 'open', 'Name': 'open', 'Description (optional)': 'open', 'Repository URL': 'open', 'Default branch': 'open' },
    'components/TynnHomePanel.tsx': { 'title': 'open', 'Active releases at once': 'open' },
    'components/TynnIssuesPanel.tsx': { 'Slice title (optional)': 'open', 'Slice description (optional)': 'open', 'Question': 'open', 'Success boundary': 'open', 'Baseline': 'open', 'Representative data': 'open', 'Time-box ends': 'open', 'Slice (number or id)': 'open', 'Claim': 'open', 'Scope (optional)': 'open', 'CLOSE_ASK[action]': 'open', 'Title': 'open', 'Description': 'open', 'Search issues': 'search' },
    'components/TynnProjectLink.tsx': { 'data-field=tynn-project-name': 'open', 'data-field=tynn-project-slug': 'open' },
    'components/TynnRulesPanel.tsx': { 'Why you reject it': 'open', 'def.label': 'open', 'Why (optional)': 'open', 'Why': 'open' },
    'components/TynnSlicePanel.tsx': { 'Why it is rejected': 'open', 'Title': 'open', 'Description': 'open', 'Acceptance criteria': 'open', 'Task title': 'open' },
    'components/TynnSpikesPanel.tsx': { 'data-spike-decision': 'open', '`Spike #${s.number} metric`': 'open', '`Spike #${s.number} value`': 'open', '`Spike #${s.number} conditions`': 'open', 'data-spike-follow-title': 'open', 'data-spike-follow-description': 'open', 'data-spike-no-follow-reason': 'open' },
    'components/WhoHasAccess.tsx': { 'Code from your authenticator app': 'secret', '`Type ${name} to remove it`': 'confirm' },
    'components/Workspace.tsx': { 'name': 'open', 'path': 'open', 'input': 'open' },
};
