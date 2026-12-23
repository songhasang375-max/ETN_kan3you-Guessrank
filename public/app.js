const socket = io();
const $ = id => document.getElementById(id);
let joined = false;
$('join').onclick = () => socket.emit('join',{code:$('room').value,nickname:$('nick').value});
$('start').onclick = () => socket.emit('start');
$('guess').onclick = () => socket.emit('guess',{rank:$('rank').value,playerNickname:$('playerNick').value});
socket.on('joined', d => { joined=true; $('status').textContent='방 '+d.code+' 참가 완료!'; });
socket.on('notice', t => $('status').textContent=t);
socket.on('players', ps => $('players').innerHTML='<b>참가자</b><br>'+ps.map(p=>`${p.nickname} · ${p.score}점 · 목숨 ${p.lives}`).join('<br>'));
socket.on('round', d => { $('clip').src=d.url; $('clip').load(); $('result').textContent='영상의 티어와 별명을 맞혀봐!'; $('rank').value=''; $('playerNick').value=''; });
socket.on('roundOver', d => {
 $('guess').disabled = true;
 $('result').textContent = `${d.winner} 정답! +${d.earned}점 · 정답: ${d.correctRank} / ${d.correctNickname} · 3초 후 다음 영상`;
 let left = 3;
 const tick = () => { if (left <= 0) return; $('result').textContent = `${d.winner} 정답! +${d.earned}점 · 다음 영상 ${left}초 전`; left--; if (left >= 0) setTimeout(tick, 1000); };
 tick();
});
socket.on('wrongGuess', d => $('result').textContent = d.message);
socket.on('round', d => { $('guess').disabled = false; });
socket.on('finished', () => { $('guess').disabled = true; $('result').textContent='모든 영상 출제 완료!'; });
$('upload').onclick = async () => {
 const f=$('file').files[0]; if(!f){$('uploadStatus').textContent='영상을 선택해줘.';return;}
 const data=new FormData(); data.append('video',f); data.append('password',$('password').value); data.append('nickname',$('videoNick').value); data.append('rank',$('videoRank').value);
 $('uploadStatus').textContent='업로드 중...';
 try { const r=await fetch('/api/videos',{method:'POST',body:data}); const j=await r.json(); $('uploadStatus').textContent=r.ok?'영상 등록 완료!':(j.error||'실패'); }
 catch(e){$('uploadStatus').textContent='업로드 실패: '+e.message;}
};
