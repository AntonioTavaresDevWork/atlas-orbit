const { Worker } = require('worker_threads');
const path = require('path');
const koffi = require('koffi');
const user32 = koffi.load('user32.dll');
const KI = koffi.struct('KI2',{wVk:'uint16',wScan:'uint16',dwFlags:'uint32',time:'uint32',dwExtraInfo:'uintptr_t'});
const MI = koffi.struct('MI2',{dx:'int32',dy:'int32',mouseData:'uint32',dwFlags:'uint32',time:'uint32',dwExtraInfo:'uintptr_t'});
const IN = koffi.struct('IN2',{type:'uint32',u:koffi.union('U2',{mi:MI,ki:KI})});
const SendInput = user32.func('uint32 __stdcall SendInput(uint32 n, IN2 *p, int cb)');
const w = new Worker(path.join(__dirname,'../src/main/input/win-hook-worker.js'));
const got=[];
w.on('message', m => { got.push(m); console.log('msg', JSON.stringify(m)); });
w.on('error', e => console.log('err', e));
setTimeout(()=>{
  w.postMessage({type:'triggers', triggers:[{platform:'win32',device:'key',code:0x87,mods:{}}]});
  setTimeout(()=>{
    const r1 = SendInput(1,{type:1,u:{ki:{wVk:0x87,wScan:0,dwFlags:0,time:0,dwExtraInfo:0}}},koffi.sizeof(IN));
    SendInput(1,{type:1,u:{ki:{wVk:0x87,wScan:0,dwFlags:2,time:0,dwExtraInfo:0}}},koffi.sizeof(IN));
    console.log('sent', r1, 'sizeof', koffi.sizeof(IN));
    setTimeout(()=>{ w.postMessage({type:'record',on:true});
      setTimeout(()=>{ SendInput(1,{type:1,u:{ki:{wVk:0x86,wScan:0,dwFlags:0,time:0,dwExtraInfo:0}}},koffi.sizeof(IN)); SendInput(1,{type:1,u:{ki:{wVk:0x86,wScan:0,dwFlags:2,time:0,dwExtraInfo:0}}},koffi.sizeof(IN));
        setTimeout(()=>{ w.postMessage({type:'stop'}); setTimeout(()=>process.exit(0),300); },400);
      },200);
    },400);
  },300);
},500);
