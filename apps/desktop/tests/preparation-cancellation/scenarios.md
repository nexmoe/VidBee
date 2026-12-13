# Isolated diagnostic scenarios for #545

Scope: the deterministic cancellation-during-preparation subset on revision
040d2ebe806174cda223c8afe9f513121a08e992. This is not proof of the reporter's
unobserved Windows environment or any extractor failure.

Scenario: user cancels before the extension returns preparation settings
Given a fresh profile, real Desktop IPC/host/SQLite queue, one download slot,
and a synthetic extension connected through the production loopback protocol
When a download starts, its cookie request is held, and the user cancels it
Then one cancelled lifecycle closes its attempt and releases queue capacity
And removing its history resolves promptly, without the 30-second stop timeout
And releasing the held response never starts a child for that cancelled task
And an unrelated download obtains the slot before that response is released
And it subsequently completes after its own preparation response is released

Scenario: user sees a responsive renderer while removal awaits a task
Given the actual history component has a cancelled item selected
When the user confirms deleting selected history
Then renderer JavaScript continues to respond, and a failed removal is visible
And the baseline may leave the confirmation controls busy until its timeout

Scenario: user can cancel a child that has already started
Given a synthetic executable is running through the actual yt-dlp wrapper
When cancellation and history removal are requested through Desktop IPC
Then the child exits, one attempt closes, and history removal succeeds

Scenario: user can pause preparation and resume later
Given the extension response has not returned
When a task is paused and the late response is released
Then the task remains paused, closes once, and does not start a child
When the user resumes it after disconnecting the synthetic extension
Then one new attempt finishes successfully

Scenario: user retains a visible history row on genuine filesystem failure
Given a completed history item points to an owned nonempty directory
When the user chooses the actual history row's Delete File action
Then the error is returned and the row remains available for retry

Scenario: user sees a preparation error without a leaked queue slot
Given a controlled external preparation boundary rejects before cancellation
When the real executor is run through the persisted queue
Then the attempt closes and the queue remains usable

External boundary limitation: the executable implements only the wrapper's
stdout/progress/path, process, and exit contracts. No real extraction is claimed.
The bridge uses the production request/response handler and empty synthetic
cookies, never a real browser profile or account.
