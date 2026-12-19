/* Long panel help text (.panel-title-sub) shows two lines with a "More" toggle.
   Only notes that actually overflow get the toggle; re-checked when text or size changes. */
(function(){
  function check(el){
    if(el.classList.contains('note-open')) return;
    el.classList.add('note-clamp');
    var over = el.scrollHeight > el.clientHeight + 2;
    var btn = el.nextElementSibling && el.nextElementSibling.classList.contains('note-toggle') ? el.nextElementSibling : null;
    if(!over){ el.classList.remove('note-clamp'); if(btn) btn.hidden = true; return; }
    if(!btn){
      btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'note-toggle'; btn.textContent = 'More';
      btn.setAttribute('aria-expanded','false');
      btn.addEventListener('click', function(e){
        e.stopPropagation();
        var open = el.classList.toggle('note-open');
        btn.textContent = open ? 'Less' : 'More';
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      el.insertAdjacentElement('afterend', btn);
    }
    btn.hidden = false;
  }
  function scan(){ document.querySelectorAll('.panel-title-sub').forEach(check); }
  var t; function later(){ clearTimeout(t); t = setTimeout(scan, 150); }
  window.addEventListener('resize', later);
  new MutationObserver(later).observe(document.body, {childList:true, subtree:true, characterData:true});
  if(document.readyState !== 'loading') scan(); else document.addEventListener('DOMContentLoaded', scan);
})();
