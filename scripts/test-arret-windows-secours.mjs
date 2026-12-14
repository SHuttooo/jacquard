import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import * as proc from '../server/providers/proc.mjs';

for (const mode of ['absent','refus','succes','sorti']) {
  test('Arrêt Windows, taskkill '+mode, async ()=>{
    const signal=new AbortController().signal;
    let secours=0, appels=0;
    const enfant={pid:12345,exitCode:null,signalCode:null,kill(){secours++;return true;}};
    const lancer=(bin,args,opts)=>{
      appels++;
      assert.equal(bin,'taskkill');
      assert.deepEqual(args,['/pid','12345','/T','/F']);
      assert.ok(opts.timeout>0 && opts.windowsHide);
      const e=new EventEmitter();
      queueMicrotask(()=>{
        if(mode==='sorti') enfant.exitCode=0;
        if(mode==='absent') e.emit('error',new Error('ENOENT'));
        e.emit('close',mode==='succes'?0:1);
      });
      return e;
    };
    proc.arreterArbreWindows(enfant,signal,lancer);
    proc.arreterArbreWindows(enfant,signal,lancer);
    assert.equal(await proc.arretArbreConfirme(signal),mode==='succes');
    assert.equal(appels,1);
    assert.equal(secours,mode==='absent'||mode==='refus'?1:0);
  });
}
