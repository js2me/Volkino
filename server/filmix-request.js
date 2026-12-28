'use strict';

// Socket idle timeouts alone do not cover DNS, TLS or a trickling response.
// End the underlying metadata request when its poster's time budget is spent.
module.exports = function requestUntil(deadline, start) {
  return new Promise(function (resolve, reject) {
    var request, timer;
    function complete(value) { clearTimeout(timer); resolve(value); }
    function fail(error) { clearTimeout(timer); reject(error); }
    function expire() {
      fail(new Error('Filmix не ответил вовремя'));
      if (request) request.destroy();
    }
    var remaining = deadline - Date.now();
    if (remaining <= 0) return expire();
    timer = setTimeout(expire, remaining);
    try { request = start(complete, fail); }
    catch (error) { fail(error); }
  });
};
