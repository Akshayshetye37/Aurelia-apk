(function(){
  function canReadLS(){try{window.localStorage.getItem("__aurelia_ls_test__");return true}catch(e){return false}}
  function canWriteLS(){var key="__aurelia_ls_test__";try{window.localStorage.setItem(key,"1");var ok=window.localStorage.getItem(key)==="1";window.localStorage.removeItem(key);return ok}catch(e){try{window.localStorage.removeItem(key)}catch(_){}return false}}
  var readable=canReadLS(),writable=canWriteLS();
  function unavailable(cause){var error=new Error("Persistent device storage is unavailable. This change cannot survive closing the app.");error.code="AURELIA_PERSISTENCE_UNAVAILABLE";if(cause)error.cause=cause;return error}
  window.__aureliaStorage={
    getItem:function(key){if(!readable)throw unavailable();try{return window.localStorage.getItem(key)}catch(e){throw unavailable(e)}},
    setItem:function(key,value){if(!writable)throw unavailable();var text=String(value);try{window.localStorage.setItem(key,text);if(window.localStorage.getItem(key)!==text)throw new Error("Persistent storage read-back did not match the saved value.")}catch(e){throw unavailable(e)}},
    removeItem:function(key){if(!readable)throw unavailable();try{window.localStorage.removeItem(key)}catch(e){throw unavailable(e)}},
    memoryOnly:false,isAvailable:function(){return writable}
  };
})();
