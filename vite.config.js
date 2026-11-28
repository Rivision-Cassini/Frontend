import { defineConfig } from 'vite';

export default defineConfig({
    appType: 'mpa',

    
    server: {
        proxy: {
            '/ors': 'http://localhost:8080',  
            '/api': 'http://localhost:8000'   
        }
    }
});