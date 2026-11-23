/**
 * Pi's self-update would install Pi from pi.dev, and with a renamed package it would uninstall
 * TapeLoop (docs/adr/0001-pi-wrapper.md, fact 6). TapeLoop owns its update path instead.
 */
export const SELF_UPDATE_MESSAGE = `tapeloop: \`tapeloop update\` does not update Pi or TapeLoop.
TapeLoop pins its Pi version and ships Pi updates in TapeLoop releases.
To update TapeLoop, reinstall it with the package manager you installed it with.
These still work: \`tapeloop update --extensions\`, \`tapeloop update <source>\`, \`tapeloop update --models\`.`;
