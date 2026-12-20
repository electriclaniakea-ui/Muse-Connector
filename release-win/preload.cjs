const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('setup',{request:action=>ipcRenderer.invoke('setup',action)})
