
// script.js - Face-swap + WebRTC (manual signaling) prototype
let videoElement = document.createElement('video');
videoElement.autoplay = true;
videoElement.playsInline = true;
videoElement.muted = true;

const canvas = document.getElementById('outputCanvas');
const ctx = canvas.getContext('2d');

let uploadedImage = null;
document.getElementById('imgUpload').addEventListener('change', (ev)=>{
  const f=ev.target.files && ev.target.files[0];
  if(!f) return;
  const img = new Image();
  img.onload = ()=> uploadedImage = img;
  img.src = URL.createObjectURL(f);
});

let camera = null;
const faceMesh = new FaceMesh({
  locateFile: (file) => `https://unpkg.com/@mediapipe/face_mesh/${file}`
});
faceMesh.setOptions({
  maxNumFaces: 1,
  refineLandmarks: true,
  minDetectionConfidence: 0.5,
  minTrackingConfidence: 0.5
});
faceMesh.onResults(onFaceResults);

async function startCamera(){
  const stream = await navigator.mediaDevices.getUserMedia({video:{width:640,height:480}, audio:false});
  videoElement.srcObject = stream;
  await videoElement.play();
  camera = new Camera(videoElement, {
    onFrame: async ()=> { await faceMesh.send({image: videoElement}); },
    width: 640, height: 480
  });
  camera.start();
}

document.getElementById('startCam').addEventListener('click', ()=>{
  startCamera().catch(console.error);
});

function onFaceResults(results){
  // draw background (video frame)
  ctx.save();
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(results.image, 0, 0, canvas.width, canvas.height);

  if(results.multiFaceLandmarks && results.multiFaceLandmarks.length>0){
    const lm = results.multiFaceLandmarks[0];

    // get key points: left eye outer (33), right eye outer (263), nose tip (1), left cheek (234), right cheek (454)
    const pLeft = lm[33], pRight = lm[263], pNose = lm[1];
    const xLeft = pLeft.x * canvas.width, yLeft = pLeft.y * canvas.height;
    const xRight = pRight.x * canvas.width, yRight = pRight.y * canvas.height;
    const xNose = pNose.x * canvas.width, yNose = pNose.y * canvas.height;

    // face angle and scale estimate
    const dx = xRight - xLeft, dy = yRight - yLeft;
    const angle = Math.atan2(dy, dx);
    const faceWidth = Math.hypot(dx, dy);
    const scale = faceWidth / 240.0; // tuning constant based on sample image width

    if(uploadedImage){
      // draw the uploaded image centered at nose, scaled and rotated to match face
      ctx.save();
      ctx.translate(xNose, yNose);
      ctx.rotate(angle);
      const imgW = uploadedImage.width * scale;
      const imgH = uploadedImage.height * scale;
      ctx.drawImage(uploadedImage, -imgW/2, -imgH/2, imgW, imgH);
      ctx.restore();
    } else {
      // if no uploaded image, draw a translucent face rectangle to show tracking
      ctx.save();
      ctx.translate(xNose, yNose);
      ctx.rotate(angle);
      ctx.fillStyle = "rgba(255,255,255,0.06)";
      ctx.fillRect(-faceWidth/1.6, -faceWidth/1.8, faceWidth*1.2, faceWidth*1.6);
      ctx.restore();
    }

    // optional: draw landmarks for debug
    //drawLandmarks(ctx, lm);
  }

  ctx.restore();
}

// minimal landmark drawer for debugging (not used by default)
function drawLandmarks(ctx, lm){
  ctx.fillStyle="red";
  for(let i=0;i<lm.length;i++){
    ctx.beginPath();
    ctx.arc(lm[i].x*canvas.width, lm[i].y*canvas.height, 2, 0, Math.PI*2);
    ctx.fill();
  }
}

/* -------------------- WebRTC (manual signaling) -------------------- */
let pc = null;
let localStream = null;

function makePeerConnection(){
  pc = new RTCPeerConnection({
    iceServers: [{urls: "stun:stun.l.google.com:19302"}]
  });
  pc.onicecandidate = (e)=>{
    if(e.candidate==null){
      // full SDP ready
      document.getElementById('localSDP').value = JSON.stringify(pc.localDescription);
    }
  };
  pc.ontrack = (e)=>{
    document.getElementById('remoteVideo').srcObject = e.streams[0];
  };
  pc.onconnectionstatechange = ()=>console.log('PC state', pc.connectionState);
  return pc;
}

async function startCallCreateOffer(){
  if(pc) pc.close();
  makePeerConnection();

  // capture canvas as stream and add to peer connection
  if(!localStream){
    localStream = canvas.captureStream(30);
  }
  // for demo we add only video tracks; no audio
  for(const t of localStream.getVideoTracks()){
    pc.addTrack(t, localStream);
  }
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  document.getElementById('localSDP').value = JSON.stringify(pc.localDescription);
}

async function answerCallCreateAnswer(){
  // Apply remote SDP (offer) first
  const remoteSDPText = document.getElementById('remoteSDP').value.trim();
  if(!remoteSDPText) { alert('Paste remote offer into the Remote SDP box before clicking Answer'); return; }
  const remote = JSON.parse(remoteSDPText);

  if(pc) pc.close();
  makePeerConnection();

  // add local canvas stream tracks
  if(!localStream) localStream = canvas.captureStream(30);
  for(const t of localStream.getVideoTracks()){
    pc.addTrack(t, localStream);
  }

  await pc.setRemoteDescription(remote);
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  document.getElementById('localSDP').value = JSON.stringify(pc.localDescription);
}

// buttons and signaling helpers
document.getElementById('startCall').addEventListener('click', startCallCreateOffer);
document.getElementById('answerCall').addEventListener('click', answerCallCreateAnswer);

document.getElementById('applyRemote').addEventListener('click', async ()=>{
  const remoteText = document.getElementById('remoteSDP').value.trim();
  if(!remoteText){ alert('Paste remote SDP JSON into Remote box'); return; }
  const obj = JSON.parse(remoteText);
  if(obj.type === 'offer'){
    // we are the answering side: set remote, create answer
    if(!pc){ makePeerConnection(); }
    await pc.setRemoteDescription(obj);
    const ans = await pc.createAnswer();
    await pc.setLocalDescription(ans);
    document.getElementById('localSDP').value = JSON.stringify(pc.localDescription);
  } else if(obj.type === 'answer'){
    // we are the offering side: set remote description
    await pc.setRemoteDescription(obj);
  } else {
    console.warn('Unknown SDP type', obj.type);
  }
});

document.getElementById('copyLocal').addEventListener('click', ()=>{
  const el = document.getElementById('localSDP');
  el.select();
  document.execCommand('copy');
});

document.getElementById('hangup').addEventListener('click', ()=>{
  if(pc) pc.close();
  pc=null;
  document.getElementById('localSDP').value='';
  document.getElementById('remoteSDP').value='';
});
