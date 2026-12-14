// Entrada de produção multiplataforma: define NODE_ENV antes de carregar o servidor.
process.env.NODE_ENV = 'production';
await import('./index.js');
