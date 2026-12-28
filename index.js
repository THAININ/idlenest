// O mesmo programa serve de app, instalador e desinstalador.
const setup = process.argv.includes('--setup') || process.argv.includes('--uninstall');
require(setup ? './setup/main.js' : './main.js');
