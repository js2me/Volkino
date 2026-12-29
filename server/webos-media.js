'use strict';
var fs = require('fs'), cp = require('child_process');

function validSize(width, height) {
  return Number.isInteger(width) && width > 0 && width <= 16384 &&
    Number.isInteger(height) && height > 0 && height <= 16384;
}

// Use one integer inset for both edges, leaving at least one pixel.
function inset(size, visible) {
  return Math.max(0, Math.min(Math.round((size - visible) / 2), Math.floor((size - 1) / 2)));
}

function centered(width, height, visibleWidth, visibleHeight) {
  var x = inset(width, visibleWidth), y = inset(height, visibleHeight);
  return {x:x, y:y, width:width - 2 * x, height:height - 2 * y};
}

function displayWindow(fit, state) {
  var width = fit.width, height = fit.height;
  var w = fit.videoWidth, h = fit.videoHeight;
  // The DOM reports display dimensions. LG crops in decoded frame pixels.
  var frame = state.videoInfo || {};
  if (!validSize(frame.width, frame.height)) {
    var program = ((state.sourceInfo || {}).programInfo || [])[0];
    frame = (program && (program.videoTrackInfo || [])[0]) || {};
  }
  if (!validSize(frame.width, frame.height)) frame = {width:w, height:h};

  // Clip the picture to the screen and map the visible fraction back to
  // the source, instead of asking LG to clip a negative output position.
  var scale = fit.mode === 'cover' ? Math.max(width / w, height / h) : Math.min(width / w, height / h);
  if (fit.mode === 'zoom') scale *= 1.33;
  var pictureWidth = fit.mode === 'stretch' ? width : w * scale;
  var pictureHeight = fit.mode === 'stretch' ? height : h * scale;
  return {
    mediaId:fit.mediaId,
    source:centered(frame.width, frame.height, frame.width * width / pictureWidth, frame.height * height / pictureHeight),
    destination:centered(width, height, pictureWidth, pictureHeight)
  };
}

function create(options) {
  options = options || {};
  var supported = options.supported === undefined ? fs.existsSync('/etc/palm') && fs.existsSync('/usr/bin/luna-send') : options.supported;
  var call = options.call || function(method, payload) {
    return new Promise(function(resolve, reject) {
      cp.execFile('/usr/bin/luna-send', ['-n','1','-f','luna://com.webos.media/' + method,JSON.stringify(payload)],
        {timeout:5000,maxBuffer:512*1024}, function(error, out) {
          if (error) return reject(error);
          try {
            var data = JSON.parse(out);
            if (!data.returnValue) throw new Error(data.errorText && data.errorText !== 'No Error' ? data.errorText : 'Медиасервис LG отклонил команду');
            resolve(data);
          } catch(e) { reject(e); }
        });
    });
  };
  function pipeline(id) {
    if (!supported) throw new Error('Медиасервис LG недоступен');
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Некорректный плеер');
    return call('getPipelineState',{mediaId:id}).then(function(response) {
      var state = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      var args = state && state.args, option = args && args[1] && args[1].option;
      if (!option || option.appId !== 'org.torrenter.watcher') throw new Error('Этот поток не принадлежит VolKino');
      return state;
    });
  }
  function setFit(fit) {
    if (!fit || ['original','cover','stretch','zoom'].indexOf(fit.mode) < 0 ||
        !validSize(fit.width, fit.height) || !validSize(fit.videoWidth, fit.videoHeight))
      throw new Error('Некорректный режим изображения');
    return pipeline(fit.mediaId).then(function(state) {
      return call('setDisplayWindow', displayWindow(fit, state));
    });
  }
  return {supported:supported, call:call, pipeline:pipeline, setFit:setFit};
}
module.exports = {create:create};
