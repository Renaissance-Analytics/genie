/**
 * WHAT BECOMES OF EVERY TYPED WORD (Tynn #1287; the owner: typed text is never lost). Every field a person can type in, by file,
 * and what is done with it. test/typed-text-list-1287.test.ts reads the renderer and holds this list to it: a new field is named
 * here or the test is red.
 *
 * - `kept`: on this computer's disk until it is sent, saved, cleared or cancelled; it survives a restart (src/renderer/kept-forms.tsx).
 * - `open`: for as long as its form is open, whatever changes meanwhile, and after a no. Not kept further YET: their number may
 *   only go down.
 * - `file`: the text of a file or a flow, which its own editor holds as unsaved.
 * - `address`: where a page is; what is typed stays while the field has the cursor.
 * - `search`: a search or a filter. Not kept.
 * - `secret`: a password, a code, a pass or a key. Never kept, in memory or on disk.
 * - `confirm`: a name typed to say yes to something that cannot be taken back. Never kept: it is typed each time.
 */
export type TypedText = 'kept' | 'open' | 'file' | 'address' | 'search' | 'secret' | 'confirm';

export const TYPED_TEXT: Readonly<Record<string, Readonly<Record<string, TypedText>>>> = {
    'components/AccountKey.tsx': { 'label': 'secret' },
    'components/AccountsSettings.tsx': { '`New name for ${account.label}`': 'open' },
    'components/AddAccountForm.tsx': { 'Name': 'open', 'called': 'open' },
    'components/AddForms.tsx': { 'name': 'kept', 'command': 'kept', 'hostPort': 'kept', 'root': 'kept', 'image': 'kept', 'port': 'kept', 'major': 'kept', 'title': 'open', 'body': 'open', 'folder': 'kept', 'scheduleCustom': 'kept' },
    'components/AddWorkspaceModal.tsx': { 'data-field=workspace-name': 'open' },
    'components/AddWorkspacePreview.tsx': { 'Search your repositories': 'search', 'url': 'open' },
    'components/AddWorkspaceWizard.tsx': { '`Name for ${r.relPath}`': 'open', 'data-field=workspace-name': 'open' },
    'components/AgentSkills.tsx': { 'Search skills and commands': 'search' },
    'components/AgiRemoteChoice.tsx': { 'Remote URL': 'open' },
    'components/AppInboxCard.tsx': { 'New script key name': 'open' },
    // Not kept further: an address pasted here can have a key in it, and is refused for it.
    'components/AppMcpServers.tsx': { 'W.urlLabel': 'open' },
    'components/AppWakeCapControl.tsx': { '`App mail turns an hour for ${agentName}`': 'open' },
    'components/ApprovalCard.tsx': { 'noteHint ?? \'Note with your answer\'': 'open' },
    'components/ArtBoardPanel.tsx': { '`Comment on ${p.title}`': 'open' },
    'components/AwsProfileFields.tsx': { 'label': 'open' },
    'components/ChatFlyout.tsx': { '!thread ? \'Message this agent\' : mailOnly ? `send to ${thread.name}\'s inbox${elsewhere ? ` — in ${elsewhere}` : \'\'}` : approval && approvalKeys && lettersAnswer ? `Reply to ${addressee}, or answer with A / D` : `Message ${addressee}`': 'kept' },
    'components/ChipsRow.tsx': { 'data-find': 'search' },
    'components/ClaudeSignIn.tsx': { '`Sign-in code for ${signIn.label}`': 'secret' },
    'components/CommandWindow.tsx': { 'Search prompts, actions, workspaces, agents…  (p> a> w> @>)': 'search' },
    'components/ComplianceTables.tsx': { '`Who has it in hand: ${title}`': 'kept', 'The customer\'s questions, one on a line': 'kept', '`What you say to question ${i + 1}`': 'kept' },
    'components/ConnectMenu.tsx': { 'Share link': 'secret' },
    'components/Contacts.tsx': { 'The link you were sent, or only its code': 'secret' },
    'components/ContainerEnvField.tsx': { 'env': 'secret' },
    'components/CouncilMembers.tsx': { '`weight-${c.members.indexOf(m)}`': 'open' },
    'components/CouncilSettings.tsx': { 'council-weight': 'open', '`workflow-${name}`': 'open', 'workflow-kind': 'open' },
    'components/CouncilsPage.tsx': { 'Your reason': 'open', 'council-name': 'open', 'council-domain': 'open', 'council-subjects': 'open', 'council-kind': 'open' },
    'components/DeployAdd.tsx': { 'Folder': 'kept', 'Branch': 'kept', 'Name': 'kept', 'Environment': 'kept', 'Start command': 'kept', 'Build command': 'kept', 'Start command, if it needs one': 'kept' },
    'components/DeployBeside.tsx': { 'a.label': 'kept' },
    'components/DeployConnect.tsx': { 'Key': 'secret', 'key-ends': 'secret' },
    'components/DeployFields.tsx': { 'f.label': 'kept' },
    'components/DeployMore.tsx': { 'Worker command': 'kept', 'Worker name': 'kept', '`Name of the ${kind}`': 'kept' },
    'components/DeployPage.tsx': { 'A month': 'kept', 'Money': 'kept' },
    'components/DeployPlanCard.tsx': { '`Type ${name}`': 'confirm' },
    'components/DeployVariables.tsx': { 'Name of a setting': 'secret', 'Value of a setting': 'secret' },
    'components/DesignedTab.tsx': { 'data-tab-name': 'open' },
    'components/DocumentEditor.tsx': { 'Editor': 'file' },
    'components/ElevationPrompt.tsx': { 'password': 'secret' },
    'components/FeatureSurfaces.tsx': { 'q': 'search', 'Playwright version to install': 'open', 'def.label': 'open', 'data-settings-search': 'search', 'Threshold, percent of the window used': 'open', 'Prompt name': 'open', '`Text of ${prompt.label}`': 'open', 'New prompt name': 'open', 'New prompt text': 'open', 'host': 'open', 'pin': 'secret', 'label': 'open', 'url': 'address' },
    'components/FileOpModal.tsx': { 'name': 'open' },
    'components/FilesPanel.tsx': { 'CodeEditor': 'file' },
    'components/FlowEditorWindow.tsx': { 'Flow name': 'open', 'Editor': 'file' },
    'components/DeployRules.tsx': { 'Amount': 'open', 'Currency, three letters': 'open' },
    'components/FrontMatterDrawer.tsx': { 'title: My document\ntags:\n  - draft': 'file', '`Key ${f.key}`': 'file', 'New key': 'file', '`Value of ${field.key}`': 'file' },
    'components/GenieBrowserChrome.tsx': { 'address': 'address' },
    'components/InboxFlyout.tsx': { 'Search the AgentInbox': 'search', 'Search this thread': 'search', 'Message': 'open' },
    'components/MarketplacePane.tsx': { 'Search the Marketplace': 'search' },
    'components/McpServerPanel.tsx': { 'Filter tools': 'search' },
    'components/MobileShell.tsx': { 'text': 'open', 'pin': 'secret', 'label': 'open' },
    'components/MoveWorkspaceCard.tsx': { 'data-move-destination': 'open' },
    'components/NewAgentModal.tsx': { 'data-new-agent-field=name': 'open', 'data-new-agent-field=purpose': 'open' },
    'components/QuestionForm.tsx': { '`note${i}`': 'kept' },
    'components/ReleasePicker.tsx': { "named || 'Choose a release'": 'search' },
    'components/RepoChangesPanel.tsx': { 'New branch name': 'open', 'CommitComposer': 'open', 'Tag name': 'open' },
    'components/RequestWeights.tsx': { '`Vote weight of ${m.name}`': 'open' },
    'components/SafeModeBanner.tsx': { 'data-crash-report-text': 'open', 'data-crash-report-notes': 'open' },
    'components/Sidebar.tsx': { 'Filter workspaces': 'search' },
    'components/SitePanel.tsx': { 'moic.gen': 'address' },
    'components/TynnBoardForms.tsx': { 'Title': 'kept', 'Description': 'kept', 'Why': 'kept' },
    'components/TynnBoardPanel.tsx': { '`Why: ${step.label}`': 'kept' },
    'components/TynnFeaturesPanel.tsx': { 'Title': 'kept', 'Description': 'kept', 'Docs URL (optional)': 'kept', 'Name': 'kept', 'Description (optional)': 'kept', 'Repository URL': 'kept', 'Default branch': 'kept' },
    'components/TynnHomePanel.tsx': { 'title': 'kept', 'Active releases at once': 'kept' },
    'components/TynnIssuesPanel.tsx': { 'Slice title (optional)': 'kept', 'Slice description (optional)': 'kept', 'Question': 'kept', 'Success boundary': 'kept', 'Baseline': 'kept', 'Representative data': 'kept', 'Time-box ends': 'kept', 'Slice (number or id)': 'kept', 'Claim': 'kept', 'Scope (optional)': 'kept', 'CLOSE_ASK[action]': 'kept', 'Title': 'kept', 'Description': 'kept', 'Search issues': 'search' },
    'components/TynnProjectLink.tsx': { 'data-field=tynn-project-name': 'open', 'data-field=tynn-project-slug': 'open' },
    'components/TynnRulesPanel.tsx': { 'Why you reject it': 'kept', 'def.label': 'kept', 'Why (optional)': 'kept', 'Why': 'kept' },
    'components/TynnSignInByHand.tsx': { 'code': 'secret' },
    'components/TynnSlicePanel.tsx': { 'asks': 'kept', 'STEP_FIELDS[key].placeholder': 'kept', 'Title': 'kept', 'Description': 'kept', 'Acceptance criteria': 'kept', 'Task title': 'kept' },
    'components/TynnSpikesPanel.tsx': { 'data-spike-decision': 'kept', '`Spike #${s.number} metric`': 'kept', '`Spike #${s.number} value`': 'kept', '`Spike #${s.number} conditions`': 'kept', 'data-spike-follow-title': 'kept', 'data-spike-follow-description': 'kept', 'data-spike-no-follow-reason': 'kept' },
    'components/WhoHasAccess.tsx': { '`Type ${name} to remove it`': 'confirm' },
    'components/Workspace.tsx': { 'name': 'open', 'path': 'open', 'input': 'open' },
};
