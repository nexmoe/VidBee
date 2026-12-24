# Frozen shared implementations

All 55 shared disposition files are byte-for-byte from `aeb83777`. They are differential test inputs, never implementation dependencies.
The one exception is `types/index.ts`, which adds the owner-approved optional field
`DownloadHistoryItem.memberPaths` (PLAN.md amendments 2026-12-24). The shared ledger
checks it against the original source plus exactly that insertion.

- `types/index.ts`: `5d1df871257b054b00864f342a5b90e409f7105cd8dcb1dd56ab85e49ae88782`
- `types/auth.ts`: `4a0ef247e0f95da1db8e24caa11c4cfa819e6b0951dff2ba4f730377dc6af193`
- `types/ipc.ts`: `e44ed57588c7eb456f11135aac17b2a4c93b43ceae0d86d39984431d3ed4b621`
- `types/ytdlp-kernel.ts`: `9eba6e0af4e7af9c5bd0327f11469dc98f2b0f6b26db905dff32c4818b4e0aa0`
- `types/player.ts`: `3420667859b4a8f549f5a02514465634d9b7b0a17e6173c3f36cab48674805e0`
- `types/share-card.ts`: `34c3d7007ba50b3a22147db7307a567b52525eb051cd0a28135a0b58fdb6e7e2`
- `types/mermaid-export.ts`: `00ce0ee880cddd1289bfa960e403a61848235c5b4142b8c28a4f86b8ccf04bc1`
- `agent-chat.ts`: `a3bbf93780bd4a0152d7feb7e484f81949fed987f71ce37bf3d48ba0578dbd3a`
- `agent-errors.ts`: `e6f9352a490bb4910b57b1b2eb3d9fff6cec81462c124385acc81ed454e829e5`
- `agent-export.ts`: `aa4a9eb5dbe81d8d145f18b5bd6ba73a32e70375c0150769cda3f78131e665ca`
- `agent-history.ts`: `ca84571f974598ef20a15e9e1085cbbf6724433877dcfcb954b66395eedbf45c`
- `agent-markdown.ts`: `421657bab8796f0b588907f46379a764ba97e5b62e226256ebabbb4a2e001c53`
- `agent-notifications.ts`: `3933d168fe29f0aa448f0ae5c5ea133fe3541af9cd5ad590f6c5cb52e5de9408`
- `agent-permissions.ts`: `b469422621889638c2de6dc7a8996c68eb007cd971fa05694ceb68b1a275834e`
- `agent-progress.ts`: `128e17c4a50cf9e58dbd65c5d5ac094e16504a81555d4887d77508a3e4a50c09`
- `agent-settings.ts`: `1832ef36eb7ac8255f6772b10126dbf7d7caf9779867ab03eb89a448f0e91503`
- `agent-subtitles.ts`: `ba254cac7fe2e03a65993a7e84a5679dbd490b9d8c5e7ffd9ebcecdac043d527`
- `agent-task.ts`: `41a0daf58488f9a387cfe61ff818ebbe1788212e69fd5af24b0b3e78e87702e3`
- `agent-thread-patch.ts`: `23f994e77d47a4ff4da9fa6ad0668caea856f65255bf7f6e6875c8997b323c88`
- `agent-ui.ts`: `fa50719ec9864df848c865a3a0f25bf844847a086fbecc741c42438ea38a9f07`
- `ai-presets.ts`: `f4b1fa0aa3d987ce5e7294668970e1bcb70efdaece300eef64f1f0416f2128bd`
- `ai-prompt-text.ts`: `f1102ef8dd00e91d269c6a5bb80bacdeb1cf817baea4cb3580f29b35c8b5cb1f`
- `ai-prompts.ts`: `2a75441afad6c20e3b6ab88f477e2c22eee1d0a923fd150f9abf9bcf054cca63`
- `ai-provider-groups.ts`: `05509d48ce6a0a9f54a7d21cd05c314db2eaf76c33a215640348bd6a5498d257`
- `ai-run.ts`: `9a77e96865946cd3a83f38905ee79fd02e046dc5362b8e9a115e93f907c4dd60`
- `ai-thinking.ts`: `3f5c20823600420d9a4c7a596ddfa1f8248264b36b2faacd66f5c447508bbfae`
- `ai-types.ts`: `1bc767eeb6343069b08eaa4bd5777219dbdaf76bbd3f6c23c3d0e4697ff4fda4`
- `app-icon-menu.ts`: `7c748999b3011aad7442d03bb1d30ffe943f8088e31d6e1b65d77f986ae7ef51`
- `builtin-skills.ts`: `67513a6e4ad0319b3787d103839a8ac070435a7006cce182fbf109029d277dc7`
- `constants.ts`: `4507803de5d60120301aa9a6933a879fcb8f3b70396da382b4fd75bf9c08c9c1`
- `extension-chat-state.ts`: `ef01d640973c5c12a7b259c3a34f087d2bec264497f2b367f3b7cb6fe35761c1`
- `extension-chat.ts`: `76cbe9c9d7e79a7284567f4ab369fad1ca7795f97571599c42ca72660ba98823`
- `extension-cookies.ts`: `1ad9fc8c50a6c4d1d7ba1da9eb77776cd74eaffdfa1b1d2f49834b057623e9b7`
- `extension-identity.ts`: `545f7294414755523f6042cbdd1dff4ed26f57988bccceeb8458f47d96f78159`
- `extension-overview-reuse.ts`: `edbec2cac824305ccce6586caf1a158f3f25c6faf797584fc515d87865440937`
- `extension-overview.ts`: `339f12db10ef4f38e1a0adacc8cf58a1410b0dfb1519222c2a6f2be0d2b32ceb`
- `extension-source-url.ts`: `cc67992803ed91dc6a8390d58aaa8be1061cac4742ddfeef39b32f0c741d3e40`
- `extension-transcript.ts`: `7af3d505a2da0c66ffc11ac372fa5f2c727940b9de113f33c3c88bcb5fee319c`
- `live-log.ts`: `1785a219f435105170a682e1c1a0cafa4beeaacf97fe7a6a1f10d95d303b41d1`
- `mcp.ts`: `3cb3fd234cc075d8fac666035dd0bc4df409fcaab73ec281129b95e837bb1f79`
- `media-transform.ts`: `84b14018e507ddecdf795c895c9c55c8bbac825dd6ea805a3d3ec0efd1ca9ecf`
- `overview-result.ts`: `0d79f7ca5b1c27f7c175d74786b159a492930f2273eb686b3e41530a1acca8da`
- `skill-install.ts`: `c03b7cc1cf88c121fe92888b11e4f00c329c12925ff6f4164df17a9b6354a7d0`
- `source-media-kind.ts`: `bde5f68099575bc18b2d49ce0a794f616551e6a55f58f4366b14d70a01b5ddee`
- `subtitle-export.ts`: `3f7d731b970e9847427dce983d0880bac39a2cbbf96f435e86b2d1ffed21cec1`
- `transcript-export.ts`: `6026121e90bef59a5d9999a9910d013a55f2750834066affc99de785f29acf10`
- `tts-models.ts`: `3aea2c927822deff3b797919f01ab71f2d74b9649ae9f951f3c73fa6aef5d7dd`
- `video-identity.ts`: `c8747ab62af3f84bcf09e85e52f33fbde4c1f98eb549db82b945adca671dc73e`
- `video-localization.ts`: `46dcfcf90b0f10da5bfbf06c93b8dd9db46ce28f5eb33d8725da17e90b602bbf`
- `whats-new.ts`: `dfba6b2f74fe750a5c6cad7493bd18a8969d2d2c580da126cf86d84b3736117b`
- `utils/download-file.ts`: `a2cf9315b0b6511908d87520cec6332ab78f828051af3e5772cd9b5e64444944`
- `utils/format-preferences.ts`: `e57e11438508c86e8dfacd2897512857f8dfdd99856584921ed5b3220fd5c468`
- `utils/native-playable.ts`: `22c25e9d689bffd0398bf23c34c98ba3d080ed195e925f159efba469d20b183b`
- `utils/pending-download.ts`: `cac57f76044f1d7b7f21b0a977fd25660c24aa60cc3aa0fe39308e3d8a6476e3`
- `utils/video-info-metadata.ts`: `e2b83eb84a4b15f3871876e2f319973dc8417bd2979d0734e314d37e899843b6`
