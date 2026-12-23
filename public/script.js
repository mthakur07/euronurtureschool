const toggle=document.querySelector('.menu');const nav=document.querySelector('.nav');if(toggle&&nav){toggle.addEventListener('click',()=>{const open=nav.classList.toggle('open');toggle.setAttribute('aria-expanded',String(open));toggle.textContent=open?'×':'☰'});nav.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>{nav.classList.remove('open');toggle.setAttribute('aria-expanded','false');toggle.textContent='☰'}))}
const topBtn=document.querySelector('.topbtn');if(topBtn){window.addEventListener('scroll',()=>topBtn.style.display=window.scrollY>400?'block':'none',{passive:true});topBtn.addEventListener('click',()=>window.scrollTo({top:0,behavior:'smooth'}))}
const reveals=document.querySelectorAll('.reveal');if('IntersectionObserver'in window){const io=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting){e.target.classList.add('show');io.unobserve(e.target)}}),{threshold:.12});reveals.forEach(el=>io.observe(el))}else reveals.forEach(el=>el.classList.add('show'));
const lightbox=document.querySelector('.lightbox');if(lightbox){const lbimg=lightbox.querySelector('img');document.querySelectorAll('[data-gallery]').forEach(img=>img.addEventListener('click',()=>{lbimg.src=img.src;lbimg.alt=img.alt;lightbox.style.display='flex'}));lightbox.addEventListener('click',e=>{if(e.target===lightbox||e.target.tagName==='BUTTON')lightbox.style.display='none'});document.addEventListener('keydown',e=>{if(e.key==='Escape')lightbox.style.display='none'})}


// Quick enquiry popup on every page
const enquiryModal=document.querySelector('#enquiryModal');
const openEnquiry=()=>{if(!enquiryModal)return;enquiryModal.classList.add('open');document.body.style.overflow='hidden';const first=enquiryModal.querySelector('input');if(first)first.focus()};
const closeEnquiry=()=>{if(!enquiryModal)return;enquiryModal.classList.remove('open');document.body.style.overflow=''};
document.querySelectorAll('[data-open-enquiry]').forEach(el=>el.addEventListener('click',e=>{e.preventDefault();openEnquiry()}));
document.querySelectorAll('[data-close-enquiry]').forEach(el=>el.addEventListener('click',closeEnquiry));
if(enquiryModal){enquiryModal.addEventListener('click',e=>{if(e.target===enquiryModal)closeEnquiry()});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&enquiryModal.classList.contains('open'))closeEnquiry()})}
const quickForm=document.querySelector('#quickEnquiryForm');
