### Added

- Comment on a page in the agent's browser: press the page to put numbered pins on it, write a note
  for each pin, and send the comments with a picture of the page to the agent's chat. A sent comment
  shows "Sent" until the agent replies with the `reply_page_comments` tool, and then "Answered". The
  person can send all drafts at once, and the agent can use the page again while the comment mode is
  on. A joined server must also be on the new version.
- Dictate a page comment or a reply with the microphone button in its card. It uses the voice
  settings of the composer and adds the text to the note without sending it.
- Refine the page comments: a separate "All comments" panel with page and resolved filters, a
  compact compose card with an agent chip, speech-pin markers in the agent's colour, inline edit of
  every comment of the person, a delete modal, and the context of the pressed element.

- Share the page comments with the members who can see the agent and the tab on a joined server,
  with the author of each comment and reply, the `page-comments-v1` capability and its routes.

- Show the page comments of a joined server over the live view in the desktop app and the web
  client, with the same cards and panel, the author of each entry, actions only on your own entries,
  and a read-only panel when you can only view the agent. The old comment bar and page menu item are
  gone.

- Put the card at its marker on a joined server, keep it clear of the panel, and give the focus back
  to the page when it closes. A press at the tip of a saved marker opens its thread. A member with
  view access gets a read-only panel.
