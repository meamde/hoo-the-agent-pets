const fs=require('fs'),path=require('path'),vm=require('vm');
function harness(){
 const handlers=new Map();const messages=[];
 const wc=()=>({send:(...a)=>messages.push(a),on(){},setWindowOpenHandler(){},loadFile(file){this.file=file},isDestroyed:()=>false});
 class Window{constructor(){this.webContents=wc();this.contentView={addChildView(){}};}isDestroyed(){return false}close(){}loadFile(file){this.file=file}on(){}show(){}focus(){}setTitle(){}isVisible(){return true}getContentSize(){return[1200,800]}}
 class View{constructor(){this.webContents=wc();}setBounds(){}setVisible(){}setBackgroundColor(){}}
 const electron={app:{getPath:()=>'/tmp/session-pets-test-data',whenReady:()=>({then(){}}),on(){}},BrowserWindow:Window,WebContentsView:View,shell:{openExternal(){}},ipcMain:{handle:(name,fn)=>handlers.set(name,fn),on(){}},screen:{},dialog:{},Tray:class{},Menu:{},nativeImage:{}};
 const context=vm.createContext({require:name=>name==='electron'?electron:require(name.startsWith('./')?path.join(__dirname,'..',name):name),__dirname:path.join(__dirname,'..'),console,process,Buffer,setTimeout,clearTimeout});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../main.js'),'utf8'),context);
 return {handlers,messages,context,codex:vm.runInContext('codex',context)};
}
module.exports={harness};
